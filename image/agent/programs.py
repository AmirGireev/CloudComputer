# Gets programs that Debian does not have and makes them work for several people on one PC.
import glob
import hashlib
import json
import os
import sys
import time
import urllib.request

ARCHIVES = "/var/cache/apt/archives"
CRAFT = "https://github.com/storytold/{name}/releases/download/v{version}/{name}-{version}-linux-x86_64.deb"
FILES = {
    "pdfcraft": ("0.23.2", "a3bb94c645d0fa77fc948dacf21199bdd3fd9812f0d506268a97507635e344f8"),
    "wordcraft": ("0.22.0", "ca0923d20b50fe2d56a7ac2b663d11375200068e4d8e58816267c4759defa19b"),
    "deckcraft": ("0.20.0", "523211d540a89bf9e9750ed08dfe5b00a35a7c33e8b0fba3175d542601be58b7"),
    "gridcraft": ("0.20.0", "d1ef4643993a770c53bb9b884550dd991c79ba7e8f41174750b8769c6c062958"),
    "photocraft": ("0.24.6", "56588294050866c4918ef84c8b50f19002ee9f34f5e8e85d787da04f6b72e1c2"),
}
SOURCES = {
    "code": ("https://packages.microsoft.com/keys/microsoft.asc", "https://packages.microsoft.com/repos/code", "stable"),
    "google-chrome-stable": ("https://dl.google.com/linux/linux_signing_key.pub", "https://dl.google.com/linux/chrome/deb", "stable"),
    "nodejs": ("https://deb.nodesource.com/gpgkey/nodesource.gpg.key", "https://deb.nodesource.com/node_26.x", "nodistro"),
}
DRAWING = ["mesa-vulkan-drivers", "libx11-xcb1", "libxcursor1", "libxi6", "libxrandr2", "libxkbcommon-x11-0"]
CODE_SETTINGS = {
    "workbench.welcomePage.experimentalOnboarding": False, "workbench.startupEditor": "none", "workbench.secondarySideBar.defaultVisibility": "hidden", "window.titleBarStyle": "native",
    "telemetry.telemetryLevel": "off", "update.mode": "none", "terminal.integrated.gpuAcceleration": "off",
}
FIREFOX = "/opt/cloudpc/firefox"
CARD = "--use-gl=angle --use-angle=gl --ignore-gpu-blocklist"
GAMES = f"""gpu=({CARD})
if [ -e /run/cloudpc/card ]; then . /run/cloudpc/card; else gpu+=(--disable-gpu-compositing); fi
"""
DRAW = f"""gpu=(--disable-gpu)
if [ -e /run/cloudpc/card ]; then . /run/cloudpc/card; gpu=({CARD}); fi
"""
OWN_COMMAND = {
    "code": ("code", "/usr/share/code/code", DRAW + """export DONT_PROMPT_WSL_INSTALL=1
data="$HOME/.config/Code/${CLOUDPC_PERSON:-shared}"
if [ ! -e "$data/User/settings.json" ]; then
  mkdir -p "$data/User"
  cp /usr/local/share/cloudpc/code.json "$data/User/settings.json"
fi
exec /usr/bin/code --no-sandbox "${gpu[@]}" --password-store=basic --user-data-dir="$data" --extensions-dir="$HOME/.vscode/extensions" "$@"
"""),
    "google-chrome-stable": ("google-chrome", "/usr/bin/google-chrome-stable", GAMES + """data="$HOME/.config/google-chrome/${CLOUDPC_PERSON:-shared}"
pgrep -f -- "--user-data-dir=$data" > /dev/null || rm -f "$data"/Singleton*
unshare -U true 2> /dev/null || open=(--no-sandbox --test-type)
exec /usr/bin/google-chrome-stable "${open[@]}" "${gpu[@]}" --disable-smooth-scrolling --hide-crash-restore-bubble --password-store=basic --no-first-run --no-default-browser-check --user-data-dir="$data" "$@"
"""),
}


def download(address):
    data, tries = b"", 6
    while True:
        try:
            request = urllib.request.Request(address, headers={"Range": f"bytes={len(data)}-"} if data else {})
            with urllib.request.urlopen(request, timeout=60) as answer:
                if data and answer.status != 206:
                    data = b""
                missing = answer.length
                while part := answer.read(1 << 18):
                    data += part
                    missing = None if missing is None else missing - len(part)
            if not missing:
                return data
        except OSError:
            if tries == 1:
                raise
        tries -= 1
        if not tries:
            raise OSError(f"the download of {address} broke off")
        time.sleep(3)


def write(path, text, mode=0o644):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as out:
        out.write(text)
    os.chmod(path, mode)


def add_source(name):
    key, address, suite = SOURCES[name]
    ring, source = f"/etc/apt/keyrings/cloudpc-{name}.asc", f"/etc/apt/sources.list.d/cloudpc-{name}.sources"
    if not os.path.exists(source):
        write(ring, download(key).decode())
        write(source, f"Types: deb\nURIs: {address}\nSuites: {suite}\nComponents: main\nArchitectures: amd64\nSigned-By: {ring}\n")
    if name == "google-chrome-stable":
        write("/etc/default/google-chrome", 'repo_add_once="false"\nrepo_reenable_on_distupgrade="false"\n')


def fetch_file(name):
    version, wanted = FILES[name]
    path = f"{ARCHIVES}/{name}_{version}_amd64.deb"
    if not os.path.exists(path):
        print(f"Downloading {name}", file=sys.stderr, flush=True)
        data = download(CRAFT.format(name=name, version=version))
        if hashlib.sha256(data).hexdigest() != wanted:
            raise ValueError(f"the download of {name} was damaged")
        with open(f"{path}.part", "wb") as out:
            out.write(data)
        os.replace(f"{path}.part", path)
    return path


def prepare(names):
    ready = []
    for name in names:
        if name in SOURCES:
            add_source(name)
        ready += [fetch_file(name), *DRAWING] if name in FILES else [name]
    return list(dict.fromkeys(ready))


def fit_firefox():
    places = {"policies.json": "/etc/firefox-esr/policies/policies.json", "firefox-esr.desktop": "/usr/local/share/applications/firefox-esr.desktop"}
    if not os.path.isdir(FIREFOX):
        return
    for name, target in places.items():
        with open(f"{FIREFOX}/{name}") as source:
            write(target, source.read())
    for command in ("firefox", "firefox-esr"):
        if not os.path.lexists(f"/usr/local/bin/{command}"):
            os.symlink(f"{FIREFOX}/firefox.sh", f"/usr/local/bin/{command}")


def fit(names):
    for name in names:
        if name == "firefox-esr":
            fit_firefox()
        if name not in OWN_COMMAND:
            continue
        command, program, script = OWN_COMMAND[name]
        if name == "code":
            write("/usr/local/share/cloudpc/code.json", json.dumps(CODE_SETTINGS, indent=2) + "\n")
        write(f"/usr/local/bin/{command}", f"#!/bin/bash\n# Gives every person their own settings so two screens can use this program at the same time.\n{script}", 0o755)
        for original in glob.glob("/usr/share/applications/*.desktop"):
            with open(original) as source:
                text = source.read()
            if f"Exec={program}" in text:
                write(f"/usr/local/share/applications/{os.path.basename(original)}", text.replace(f"Exec={program}", f"Exec=/usr/local/bin/{command}"))


if __name__ == "__main__":
    if sys.argv[1] == "prepare":
        print("\n".join(prepare(sys.argv[2:])))
    else:
        fit(sys.argv[2:])
