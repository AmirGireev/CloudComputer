# Adds the desktop apps of AI services, everybody on a PC signs in to them with their own account.
import base64
import os
import subprocess

import programs

KEYS = f"{os.path.dirname(os.path.abspath(__file__))}/keys"
SOURCES = {
    "claude-desktop": ("https://downloads.claude.ai/claude-desktop/key.asc", "https://downloads.claude.ai/claude-desktop/apt/stable", "stable"),
    "cursor": ("https://downloads.cursor.com/keys/anysphere.asc", "https://downloads.cursor.com/aptrepo", "stable"),
}
CHATGPT = """Types: deb
URIs: https://persistent.oaistatic.com/codex-app-prod/linux/deb
Suites: stable
Components: main
Architectures: amd64
Signed-By: /usr/share/keyrings/chatgpt-archive-keyring.gpg
"""
DEFAULTS = {"claude-desktop": 'CLAUDE_DESKTOP_ADD_REPO="false"\n', "chatgpt": 'repo_add_once="false"\n'}
CURSOR = "/etc/apt/sources.list.d/cursor.sources"
LEAN = ("claude-desktop", "chatgpt", "cursor")
ACCOUNT = programs.DRAW + """own="$HOME/.config/accounts/${CLOUDPC_PERSON:-shared}"
mkdir -p "$own"
export CLAUDE_CONFIG_DIR="$own/claude-code" CODEX_HOME="$own/codex"
mkdir -p "$CODEX_HOME"
unshare -U true 2> /dev/null || open=(--no-sandbox)
"""
START = 'exec {program} "${{open[@]}}" "${{gpu[@]}}" --password-store=basic --user-data-dir="$own/{name}" "$@"\n'
WINDOW = """[Desktop Entry]
Type=Application
Name=Gemini
Comment=Google Gemini in its own window
Exec=/usr/local/bin/google-chrome --app=https://gemini.google.com/app
Icon=/usr/local/share/icons/gemini-window.svg
Categories=Network;Office;
StartupWMClass=gemini.google.com__app
"""
STAR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="31" fill="#2f4fa8"/><path d="M32 11c2 13 8 19 21 21-13 2-19 8-21 21-2-13-8-19-21-21 13-2 19-8 21-21z" fill="#fff"/></svg>\n'
GEMINI_NAME = "gemini-window"
GEMINI = "/usr/local/share/applications/gemini-window.desktop"

programs.OWN_COMMAND.update({
    "claude-desktop": ("claude-desktop", "claude-desktop", ACCOUNT + START.format(program="/usr/bin/claude-desktop", name="claude")),
    "chatgpt": ("chatgpt", "chatgpt", ACCOUNT + START.format(program="/usr/bin/chatgpt", name="chatgpt")),
    "cursor": ("cursor", "/usr/share/cursor/cursor", ACCOUNT + "export DONT_PROMPT_WSL_INSTALL=1\n" + START.format(program="/usr/bin/cursor", name="cursor")),
})


def ready(name):
    if name in DEFAULTS:
        programs.write(f"/etc/default/{name}", DEFAULTS[name])
    if name in SOURCES and not (name == "cursor" and os.path.exists(CURSOR)):
        key, address, suite = SOURCES[name]
        ring = f"/etc/apt/keyrings/cloudpc-{name}.asc"
        text = subprocess.run(["curl", "-fsSL", "--retry", "3", "-m", "60", key], capture_output=True, text=True, check=True).stdout
        programs.write(ring, text)
        programs.write(f"/etc/apt/sources.list.d/cloudpc-{name}.sources", f"Types: deb\nURIs: {address}\nSuites: {suite}\nComponents: main\nArchitectures: amd64\nSigned-By: {ring}\n")
    if name == "chatgpt":
        with open(f"{KEYS}/chatgpt.txt") as source:
            key = base64.b64decode(source.read())
        os.makedirs("/usr/share/keyrings", exist_ok=True)
        with open("/usr/share/keyrings/chatgpt-archive-keyring.gpg", "wb") as out:
            out.write(key)
        programs.write("/etc/apt/sources.list.d/chatgpt.sources", CHATGPT)


def settle():
    if os.path.exists(CURSOR) and os.path.exists("/etc/apt/sources.list.d/cloudpc-cursor.sources"):
        os.remove("/etc/apt/sources.list.d/cloudpc-cursor.sources")


def add_gemini():
    programs.write("/usr/local/share/icons/gemini-window.svg", STAR)
    programs.write(GEMINI, WINDOW)


def installed():
    return {GEMINI_NAME} if os.path.exists(GEMINI) else set()


def renew():
    """Brings the starters in PCs made with an older version up to date."""
    old = []
    for name, (command, _, script) in programs.OWN_COMMAND.items():
        path = f"/usr/local/bin/{command}"
        if os.path.exists(path):
            with open(path) as source:
                if not source.read().endswith(script):
                    old.append(name)
    programs.fit(old)
    return old
