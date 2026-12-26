# Tracks which files changed so the same PC on several computers can be brought to the same state.
import glob
import hashlib
import json
import os
import re
import secrets
import stat
import threading

import files

BOOK = f"{files.STATE}/twin.json"
REMEMBER = 12
SKIP = re.compile(
    r"^/opt/cloudpc(/|$)|/applications/mimeinfo\.cache$|/(__pycache__|node_modules/\.cache)(/|$)|\.(part|cloudpc-new)$|"
    r"^/home/pc/\.(cache|mozilla|dbus|gvfs|pki|ICEauthority|Xauthority|xsession-errors|local/share/(Trash|gvfs-metadata|recently-used))|"
    r"^/home/pc/\.config/(pulse|dconf|mozilla|Code|google-chrome|accounts|cloudpc)(/|$)|^/home/pc/\.config/.*(\.(lock|log)|/logs)(/|$)|/xfconf/.*/(displays|xfce4-desktop)\.xml$"
)
LOCK = threading.Lock()


def load():
    try:
        with open(BOOK) as source:
            return json.load(source)
    except (FileNotFoundError, ValueError):
        return {"id": secrets.token_hex(8), "top": 0, "files": {}}


def save(book):
    os.makedirs(files.STATE, exist_ok=True)
    with open(f"{BOOK}.new", "w") as out:
        json.dump(book, out, separators=(",", ":"))
    os.replace(f"{BOOK}.new", BOOK)


def from_packages():
    found = set()
    for name in glob.glob("/var/lib/dpkg/info/*.list"):
        with open(name, errors="replace") as source:
            found.update(line for line in source.read().splitlines() if line.startswith(("/opt/", "/usr/local/", "/srv/")))
    return found


def wanted(path):
    return any(path.startswith(top + "/") for top in files.SHARED) and not SKIP.search(path)


def look(path):
    try:
        info = os.lstat(path)
    except (FileNotFoundError, NotADirectoryError):
        return None
    if stat.S_ISDIR(info.st_mode):
        return [-1, 0, 0]
    if not (stat.S_ISREG(info.st_mode) or stat.S_ISLNK(info.st_mode)):
        return None
    return [info.st_size, info.st_mtime_ns, info.st_mode]


def digest(path):
    if os.path.islink(path):
        return "link:" + os.readlink(path)
    if os.path.isdir(path):
        return "folder"
    total = hashlib.sha256()
    with open(path, "rb") as source:
        while part := source.read(1 << 20):
            total.update(part)
    return total.hexdigest()[:32] + ("x" if os.stat(path).st_mode & 0o111 else "")


def scan(paths):
    with LOCK:
        book, version, changed, touched = load(), secrets.token_hex(5), 0, False
        known, packaged = book["files"], from_packages()
        for path in set(paths) | set(known):
            old = known.get(path)
            if old is None and (not wanted(path) or path in packaged):
                continue
            seen = look(path)
            if old and old["s"] == seen:
                continue
            try:
                now = digest(path) if seen else None
            except OSError:
                continue
            touched = True
            if old and old["h"] == now:
                old["s"] = seen
                continue
            changed += 1
            known[path] = {"h": now, "v": version, "p": [old["v"], *old["p"]][:REMEMBER] if old else [], "n": book["top"] + 1, "s": seen}
        if changed:
            book["top"] += 1
        if touched or not os.path.exists(BOOK):
            save(book)
        return {"book": book["id"], "top": book["top"], "changed": changed}


def since(number):
    with LOCK:
        book = load()
    entries = [{"path": path, "h": e["h"], "v": e["v"], "p": e["p"], "size": e["s"][0] if e["s"] else 0, "at": e["s"][1] if e["s"] else 0} for path, e in book["files"].items() if e["n"] > number]
    return {"book": book["id"], "top": book["top"], "entries": entries}


def compare(mine, theirs):
    if mine is None:
        return "take"
    if mine["h"] == theirs["h"]:
        return "same"
    if theirs["v"] in mine["p"]:
        return "keep"
    if mine["v"] in theirs["p"]:
        return "take"
    return "clash"


def has_content(entry):
    return entry["h"] is not None and entry["h"] != "folder"


def weigh(entries):
    with LOCK:
        known = load()["files"]
    return [{"path": e["path"], "size": max(e["size"], 0)} for e in entries if wanted(e["path"]) and has_content(e) and compare(known.get(e["path"]), e) in ("take", "clash")]


def first_wins(mine, theirs):
    if (mine["h"] is None) != (theirs["h"] is None):
        return mine["h"] is not None
    mine_at = mine["s"][1] if mine["s"] else 0
    return (mine_at, mine["v"]) > (theirs["at"], theirs["v"])


def put(source, path):
    if os.path.isdir(path) and not os.path.islink(path):
        os.rmdir(path)
    files.place(source, path)


def drop(path):
    if os.path.isdir(path) and not os.path.islink(path):
        try:
            os.rmdir(path)
        except OSError:
            pass
    elif os.path.lexists(path):
        os.remove(path)


def keep_beside(source, path, label, mark):
    stem, extension = os.path.splitext(path)
    number = 1
    while True:
        target = f"{stem} ({label}{'' if number == 1 else f' {number}'}){extension}"
        if not os.path.lexists(target):
            files.place(source, target)
            return target
        if digest(target) == mark:
            return target
        number += 1


def take(path, entry, source):
    if entry["h"] is None:
        drop(path)
    elif entry["h"] == "folder":
        if not os.path.isdir(path):
            files.own_parents(f"{path}/x")
    else:
        put(source, path)


def absorb(folder, entries, mine_label, their_label):
    labels = [re.sub(r"[^\w .-]", "", label).strip() or "other" for label in (mine_label, their_label)]
    beside, skipped, changed = [], 0, 0
    with LOCK:
        book = load()
        known, top = book["files"], book["top"] + 1
        order = sorted(entries, key=lambda e: (e["h"] is None, -len(e["path"]) if e["h"] is None else len(e["path"])))
        for theirs in order:
            path = theirs["path"]
            if not wanted(path):
                continue
            mine, source = known.get(path), f"{folder}{path}"
            result = compare(mine, theirs)
            if result == "keep":
                continue
            if result == "same":
                if mine["v"] != theirs["v"]:
                    first, second = max(mine["v"], theirs["v"]), min(mine["v"], theirs["v"])
                    mine.update(v=first, p=list(dict.fromkeys([second, *mine["p"], *theirs["p"]]))[:REMEMBER], n=top)
                    changed += 1
                continue
            try:
                if (mine and look(path) != mine["s"]) or (has_content(theirs) and digest(source) != theirs["h"]):
                    skipped += 1
                    continue
                if result == "take":
                    take(path, theirs, source)
                    entry = {"h": theirs["h"], "v": theirs["v"], "p": theirs["p"]}
                else:
                    own_wins, settings = first_wins(mine, theirs), files.PRIVATE.search(path)
                    if own_wins:
                        if has_content(theirs) and not settings:
                            beside.append(keep_beside(source, path, labels[1], theirs["h"]))
                    else:
                        if has_content(mine) and not settings:
                            beside.append(keep_beside(path, path, labels[0], mine["h"]))
                        take(path, theirs, source)
                    winner, loser = (mine, theirs) if own_wins else (theirs, mine)
                    entry = {"h": winner["h"], "v": winner["v"], "p": list(dict.fromkeys([loser["v"], *winner["p"], *loser["p"]]))[:REMEMBER]}
                known[path] = {**entry, "n": top, "s": look(path)}
                changed += 1
            except OSError:
                skipped += 1
        if changed:
            book["top"] = top
            save(book)
    return {"changed": changed, "skipped": skipped, "beside": beside}
