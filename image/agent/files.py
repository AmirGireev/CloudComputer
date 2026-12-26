# Lists files, installs programs and merges a branch back into the PC it came from.
import os
import re
import shutil
import stat
import subprocess
import tempfile

import extras
import programs

HOME = "/home/pc"
STATE = "/var/lib/cloudpc"
SHARED = (HOME, "/usr/local", "/opt", "/srv")
PRIVATE = re.compile(
    r"^/opt/cloudpc(/|$)|/applications/mimeinfo\.cache$|/(__pycache__|node_modules/\.cache)(/|$)|^/home/pc/\.local/share/(?!(applications|fonts|icons)(/|$))|"
    r"^/home/pc/\.(config|cache|mozilla|vscode|npm|pki|dbus|gvfs|local/state)(/|$)|^/home/pc/\.(ICEauthority|Xauthority|xsession-errors|wget-hsts|lesshst|viminfo|sudo_as_admin_successful|[a-z_]*history)|"
    r"^/home/pc/\.[^/]+/(.*/)?(logs|[^/]+\.(log|lock|bak|tmp))(/|$)"
)
TEXT_LIMIT = 4 * 1024 * 1024


def inside_home(path):
    full = os.path.realpath(os.path.join(HOME, path.lstrip("/")))
    if full != HOME and not full.startswith(HOME + "/"):
        raise ValueError("that place is outside the home folder")
    return full


def listing(path):
    folder, items = inside_home(path), []
    for entry in os.scandir(folder):
        if entry.name.startswith(".") or entry.name.endswith(".desktop"):
            continue
        try:
            info = entry.stat()
        except OSError:
            continue
        items.append({"name": entry.name, "folder": entry.is_dir(), "size": info.st_size, "changed": info.st_mtime})
    items.sort(key=lambda item: (not item["folder"], item["name"].lower()))
    return {"path": os.path.relpath(folder, HOME).replace(".", "", 1) if folder == HOME else os.path.relpath(folder, HOME), "items": items}


def run(*command, **options):
    return subprocess.run(command, capture_output=True, text=True, **options)


def installed():
    rows = run("dpkg-query", "-W", "-f", "${db:Status-Abbrev}\t${Package}\n").stdout.splitlines()
    return {row.split("\t")[1] for row in rows if row.startswith("ii")} | extras.installed()


def remember_packages(name):
    os.makedirs(STATE, exist_ok=True)
    path = f"{STATE}/packages-{name}"
    if not os.path.exists(path):
        with open(path, "w") as out:
            out.write("\n".join(sorted(installed())))


def new_packages(name):
    with open(f"{STATE}/packages-{name}") as known:
        return wanted_first(installed() - set(known.read().split()))


def wanted_first(names):
    if len(names) < 2:
        return sorted(names)
    rows = run("dpkg-query", "-W", "-f", "${Package}\t${Pre-Depends}, ${Depends}, ${Recommends}\n").stdout.splitlines()
    needed = {word for row in rows if row.split("\t")[0] in names for word in re.findall(r"(?:^|[,|]) *([a-z0-9][a-z0-9+.-]*)", row.split("\t")[1])}
    return sorted(names, key=lambda name: (name in needed, name))


def shared_path(path):
    return any(path == top or path.startswith(top + "/") for top in SHARED) and not PRIVATE.search(path)


def changed_files(paths):
    keep, gone = [], []
    for path in paths:
        if not shared_path(path):
            continue
        try:
            mode = os.lstat(path).st_mode
        except FileNotFoundError:
            gone.append(path)
            continue
        if stat.S_ISREG(mode) or stat.S_ISLNK(mode):
            keep.append(path)
    return {"changed": keep, "gone": gone}


def spread(folder, paths):
    found = set(paths)
    for path in paths:
        for top, _, names in os.walk(f"{folder}/base{path}"):
            found.update(os.path.join(top, name)[len(f"{folder}/base"):] for name in names)
    return sorted(path for path in found if shared_path(path) and (os.path.islink(f"{folder}/base{path}") or not os.path.isdir(f"{folder}/base{path}")))


def earlier(branch):
    return f"{STATE}/merged-{re.sub(r'[^0-9a-f]', '', branch)}"


def merged_before(branch):
    top = f"{earlier(branch)}/files"
    return [os.path.join(folder, name)[len(top):] for folder, _, names in os.walk(top) for name in names]


def forget(branch):
    shutil.rmtree(earlier(branch), ignore_errors=True)


def base_of(folder, branch, path):
    known = f"{earlier(branch)}/files{path}"
    if os.path.lexists(known):
        return content(known)
    if os.path.exists(f"{earlier(branch)}/gone{path}/.gone"):
        return None
    return content(f"{folder}/base{path}")


def remember_merge(folder, branch, paths):
    for path in paths:
        theirs, known, gone = f"{folder}/theirs{path}", f"{earlier(branch)}/files{path}", f"{earlier(branch)}/gone{path}"
        shutil.rmtree(gone, ignore_errors=True)
        if os.path.lexists(theirs):
            os.makedirs(os.path.dirname(known), exist_ok=True)
            os.replace(theirs, known)
        else:
            if os.path.lexists(known):
                os.remove(known)
            os.makedirs(gone, exist_ok=True)
            open(f"{gone}/.gone", "w").close()


def content(path):
    if os.path.islink(path):
        return b"link:" + os.readlink(path).encode()
    if not os.path.isfile(path):
        return b"folder" if os.path.isdir(path) else None
    with open(path, "rb") as source:
        return source.read()


def is_text(data):
    return data is not None and len(data) < TEXT_LIMIT and b"\0" not in data and not data.startswith(b"link:")


def three_way(ours, base, theirs):
    with tempfile.TemporaryDirectory() as folder:
        names = []
        for name, data in (("ours", ours), ("base", base), ("theirs", theirs)):
            names.append(os.path.join(folder, name))
            with open(names[-1], "wb") as out:
                out.write(data)
        done = subprocess.run(["git", "merge-file", "-p", *names], capture_output=True)
        return done.stdout if done.returncode == 0 else None


def decide(ours, base, theirs):
    if ours == theirs or theirs == base:
        return "same", None
    if ours == base:
        return ("add" if base is None else "delete" if theirs is None else "change"), theirs
    if is_text(ours) and is_text(base) and is_text(theirs):
        merged = three_way(ours, base, theirs)
        if merged is not None:
            return ("same", None) if merged == ours else ("merge", merged)
    return "conflict", None


def preview(data):
    return data[:4000].decode(errors="replace") if is_text(data) else None


def merge_plan(folder, branch, paths):
    plan = []
    for path in spread(folder, paths):
        sides = [content(path), base_of(folder, branch, path), content(f"{folder}/theirs{path}")]
        action, _ = decide(*sides)
        if action == "same":
            continue
        entry = {"path": path, "action": action}
        if action == "conflict":
            entry.update(ours=preview(sides[0]), theirs=preview(sides[2]), oursGone=sides[0] is None, theirsGone=sides[2] is None)
        plan.append(entry)
    return plan


def own_parents(path):
    parent, missing = os.path.dirname(path), []
    while not os.path.isdir(parent):
        missing.append(parent)
        parent = os.path.dirname(parent)
    for folder in reversed(missing):
        os.mkdir(folder)
        owner = os.stat(os.path.dirname(folder))
        os.chown(folder, owner.st_uid, owner.st_gid)


def place(source, target):
    own_parents(target)
    if os.path.isdir(target) and not os.path.islink(target):
        raise IsADirectoryError(target)
    temporary = f"{target}.cloudpc-new"
    shutil.copy2(source, temporary, follow_symlinks=False)
    info = os.lstat(source)
    os.chown(temporary, info.st_uid, info.st_gid, follow_symlinks=False)
    os.replace(temporary, target)


def beside(path, label):
    stem, extension = os.path.splitext(path)
    number, candidate = 1, f"{stem} ({label}){extension}"
    while os.path.lexists(candidate):
        number += 1
        candidate = f"{stem} ({label} {number}){extension}"
    return candidate


def remove(path):
    os.remove(path)
    parent = os.path.dirname(path)
    while parent not in SHARED and os.path.dirname(parent) not in SHARED and not os.listdir(parent):
        os.rmdir(parent)
        parent = os.path.dirname(parent)


def apply_entry(entry, folder, branch, choice, label):
    path, action, theirs = entry["path"], entry["action"], f"{folder}/theirs{entry['path']}"
    if action == "conflict":
        if choice == "ours":
            return
        if entry["theirsGone"]:
            if choice == "theirs":
                remove(path)
        else:
            place(theirs, path if choice == "theirs" or entry["oursGone"] else beside(path, label))
    elif action == "delete":
        remove(path)
    elif action == "merge":
        _, merged = decide(content(path), base_of(folder, branch, path), content(theirs))
        info = os.stat(path)
        temporary = f"{path}.cloudpc-new"
        with open(temporary, "wb") as out:
            out.write(merged)
        os.chmod(temporary, info.st_mode)
        os.chown(temporary, info.st_uid, info.st_gid)
        os.replace(temporary, path)
    else:
        place(theirs, path)


def merge_apply(folder, branch, paths, choices, label):
    counts, skipped = {"add": 0, "change": 0, "merge": 0, "delete": 0, "conflict": 0}, []
    label = re.sub(r"[^\w .-]", "", label).strip() or "branch"
    for entry in merge_plan(folder, branch, paths):
        try:
            apply_entry(entry, folder, branch, choices.get(entry["path"], "both"), label)
            counts[entry["action"]] += 1
        except OSError:
            skipped.append(entry["path"])
    remember_merge(folder, branch, [path for path in spread(folder, paths) if path not in skipped])
    return {"counts": counts, "skipped": skipped}


def prepared(name):
    try:
        extras.ready(name)
        return programs.prepare([name])
    except (OSError, ValueError, subprocess.CalledProcessError):
        return []


def install(packages, folder=None):
    wanted = [name for name in packages if re.fullmatch(r"[a-z0-9][a-z0-9+.:-]*", name)]
    wanted = [name for name in wanted if name not in installed()]
    if not wanted:
        return {"installed": [], "failed": []}
    if extras.GEMINI_NAME in wanted:
        extras.add_gemini()
        wanted.remove(extras.GEMINI_NAME)
        if not wanted:
            return {"installed": [extras.GEMINI_NAME], "failed": []}
    env = {**os.environ, "DEBIAN_FRONTEND": "noninteractive", "LC_ALL": "C.UTF-8", "PKGSYSTEM_ENABLE_FSYNC": "0"}
    run("dpkg", "--configure", "-a", "--force-confold", env=env)
    archives = []
    if folder and os.path.isdir(folder):
        archives = [os.path.join(folder, f) for f in os.listdir(folder) if f.endswith(".deb") and f.split("_")[0] in wanted]
    apt = ["apt-get", "install", "-y", "-o", "DPkg::Lock::Timeout=120", "-o", "Dpkg::Options::=--force-unsafe-io", "-o", "Dpkg::Options::=--force-confold"]
    if len(archives) >= len(wanted):
        run(*apt, "--no-download", *archives, env=env)
    lean = [name for name in wanted if name in extras.LEAN]
    if lean and [prepared(name) for name in lean]:
        run("apt-get", "update", "-qq", env=env)
        run(*apt, "--no-install-recommends", *lean, env=env)
        extras.settle()
    missing = [name for name in wanted if name not in installed()]
    if missing:
        ready = {name: prepared(name) for name in missing}
        run("apt-get", "update", "-qq", env=env)
        if run(*apt, *(part for parts in ready.values() for part in parts), env=env).returncode:
            for parts in ready.values():
                run(*apt, *parts, env=env)
    now = installed()
    programs.fit([name for name in wanted if name in now])
    return {"installed": [n for n in wanted if n in now], "failed": [n for n in wanted if n not in now]}


def clean(folder):
    if re.fullmatch(STATE + r"/merge-[\w-]+", folder):
        shutil.rmtree(folder, ignore_errors=True)

