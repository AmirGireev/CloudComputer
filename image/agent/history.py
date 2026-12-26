# Saves what changed every few minutes so a PC can go back to an earlier moment.
import fcntl
import glob
import gzip
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time

import files
import twin

STORE = f"{files.STATE}/history"
SKIP = re.compile(r"/(node_modules|__pycache__|\.cache)$|^/opt/cloudpc$|\.(part|cloudpc-new)$")
LARGE = 512 << 20
MOST = 5 << 30 if os.path.ismount(STORE) else 1 << 30
FREE = 3 << 30
CHUNK = 4 << 20
HOUR = 3_600_000
FULL, HALF, DAYS = 3 * HOUR, 24 * HOUR, 14 * 24 * HOUR
KIND, MODE, USER, GROUP, SIZE, MADE, SEEN, WHAT = range(8)


class Lock:
    def __enter__(self):
        os.makedirs(f"{STORE}/objects", mode=0o700, exist_ok=True)
        os.chmod(STORE, 0o700)
        self.file = open(f"{STORE}/lock", "w")
        fcntl.flock(self.file, fcntl.LOCK_EX)

    def __exit__(self, *_):
        self.file.close()


def write(path, data):
    with open(f"{path}.new", "wb") as out:
        out.write(data)
    os.replace(f"{path}.new", path)


def listed():
    try:
        with open(f"{STORE}/saves.json") as source:
            return json.load(source)
    except (FileNotFoundError, ValueError):
        return []


def remember(saves):
    write(f"{STORE}/saves.json", json.dumps(saves, separators=(",", ":")).encode())


def state(save):
    with gzip.open(f"{STORE}/{save['state']}.gz") as source:
        return json.load(source)


def thing(number):
    return f"{STORE}/objects/{number[:2]}/{number}"


def keep(path, gentle):
    total, temporary = hashlib.sha256(), f"{STORE}/objects/new"
    with open(path, "rb") as source, open(temporary, "wb") as out:
        while part := source.read(CHUNK):
            total.update(part)
            out.write(part)
            if gentle and len(part) == CHUNK:
                time.sleep(0.04)
    number = total.hexdigest()[:40]
    if not os.path.exists(thing(number)):
        os.makedirs(os.path.dirname(thing(number)), exist_ok=True)
        os.replace(temporary, thing(number))
    return number


def walk(folder, packaged):
    try:
        entries = list(os.scandir(folder))
    except OSError:
        return
    for entry in entries:
        path = entry.path
        if SKIP.search(path) or path in packaged or not (path.startswith(files.STATE) or files.shared_path(path)):
            continue
        try:
            info = entry.stat(follow_symlinks=False)
        except OSError:
            continue
        yield path, info
        if stat.S_ISDIR(info.st_mode):
            yield from walk(path, packaged)


def look(before, gentle):
    now = {}
    for top in (*files.SHARED, *glob.glob(f"{files.STATE}/merged-*")):
        for path, info in walk(top, PACKAGED.get()):
            plain = [stat.S_IMODE(info.st_mode), info.st_uid, info.st_gid]
            if stat.S_ISDIR(info.st_mode):
                now[path] = ["d", *plain, 0, 0, 0, ""]
                continue
            seen, old = [*plain, info.st_size, info.st_mtime_ns, info.st_ctime_ns], before.get(path)
            try:
                if stat.S_ISLNK(info.st_mode):
                    now[path] = ["l", *seen, os.readlink(path)]
                elif not stat.S_ISREG(info.st_mode):
                    continue
                elif old and old[KIND] in "fx" and old[MODE:WHAT] == seen:
                    now[path] = old
                elif info.st_size > LARGE:
                    now[path] = ["x", *seen, f"{info.st_size}-{info.st_mtime_ns}"]
                else:
                    now[path] = ["f", *seen, keep(path, gentle)]
            except OSError:
                continue
    return now


class Packaged:
    known = None

    def get(self):
        if self.known is None:
            found = twin.from_packages()
            self.known = {path for path in found if not os.path.isdir(path)} | {"/".join(path.split("/")[:3]) for path in found if path.startswith("/opt/")}
        return self.known


PACKAGED = Packaged()


def differs(one, other):
    return one is None or other is None or [one[KIND], one[MODE], one[WHAT]] != [other[KIND], other[MODE], other[WHAT]]


def between(old, new):
    return sorted(path for path in {**old, **new} if path.startswith(files.SHARED) and differs(old.get(path), new.get(path)) and "d" not in (old.get(path, "?")[0], new.get(path, "?")[0]))


def names(paths, most=4):
    shown = sorted((path for path in paths if not re.search(r"/\.", path)), key=lambda path: not path.startswith(files.HOME)) or paths
    return [path.removeprefix(files.HOME + "/") for path in shown[:most]]


def take(label="", kind="auto", gentle=False):
    with Lock():
        PACKAGED.known = None
        saves = listed()
        if kind == "auto" and shutil.disk_usage(STORE).free < FREE:
            return None
        before = state(saves[-1]) if saves else {"files": {}, "packages": []}
        now = {"files": look(before["files"], gentle), "packages": sorted(files.installed())}
        moved = between(before["files"], now["files"])
        added, gone = (files.wanted_first(set(a["packages"]) - set(b["packages"])) for a, b in ((now, before), (before, now)))
        same = saves and not added and not gone and not any(differs(before["files"].get(p), now["files"].get(p)) for p in {**before["files"], **now["files"]})
        if same and not label:
            return saves[-1]["id"]
        number = max(int(time.time() * 1000), saves[-1]["at"] + 1 if saves else 0)
        save = {"id": str(number), "at": number, "label": label, "kind": kind, "state": saves[-1]["state"] if same else str(number)}
        if saves:
            save.update(count=len(moved), names=names(moved), added=added[:40], packages=len(added) + len(gone))
        if not same:
            write(f"{STORE}/{number}.gz", gzip.compress(json.dumps(now, separators=(",", ":")).encode(), 3))
        remember(thin([*saves, save]))
        return save["id"]


def thin(saves):
    now, kept, last = saves[-1]["at"], [], None
    for save in saves:
        age = now - save["at"]
        step = 0 if age < FULL else HOUR // 2 if age < HALF else 24 * HOUR
        if age > DAYS or (not save["label"] and step and last is not None and save["at"] // step == last // step):
            continue
        kept.append(save)
        last = save["at"]
    if len(kept) < len(saves):
        kept = sweep(kept)
    return kept


def sweep(saves):
    sizes = {entry.name: entry.stat().st_size for folder in glob.glob(f"{STORE}/objects/??") for entry in os.scandir(folder)}
    used, total, kept = set(), 0, []
    for save in reversed(saves):
        fresh = {entry[WHAT] for entry in state(save)["files"].values() if entry[KIND] == "f"} - used
        more = sum(sizes.get(number, 0) for number in fresh)
        if kept and total + more > MOST:
            break
        used, total, kept = used | fresh, total + more, [save, *kept]
    for number in sizes.keys() - used:
        os.remove(thing(number))
    states, pictures = {save["state"] for save in kept}, {save["id"] for save in kept}
    for path in glob.glob(f"{STORE}/*.gz"):
        if os.path.basename(path)[:-3] not in states:
            os.remove(path)
    for path in glob.glob(f"{STORE}/pictures/*.jpg"):
        if os.path.basename(path).split("-")[0] not in pictures:
            os.remove(path)
    return kept


def find(number):
    save = next((save for save in listed() if save["id"] == number), None)
    if not save:
        raise ValueError("this moment is no longer saved")
    return save


def preview(number):
    with Lock():
        then, now = state(find(number)), state(listed()[-1])
    paths = between(now["files"], then["files"])
    return {
        "count": len(paths),
        "files": [{"path": path, "how": "comes back" if path not in now["files"] else "goes away" if path not in then["files"] else "changes"} for path in paths[:300]],
        "removes": files.wanted_first(set(now["packages"]) - set(then["packages"])), "installs": files.wanted_first(set(then["packages"]) - set(now["packages"])),
    }


def put(path, entry):
    if os.path.isdir(path) and not os.path.islink(path):
        os.rmdir(path)
    files.own_parents(path)
    temporary = f"{path}.cloudpc-new"
    if entry[KIND] == "l":
        if os.path.lexists(temporary):
            os.remove(temporary)
        os.symlink(entry[WHAT], temporary)
    else:
        shutil.copyfile(thing(entry[WHAT]), temporary)
        os.chmod(temporary, entry[MODE])
        os.utime(temporary, ns=(entry[MADE], entry[MADE]))
    os.chown(temporary, entry[USER], entry[GROUP], follow_symlinks=False)
    os.replace(temporary, path)


def back(number, label):
    goal = find(number)
    take(f"Before going back to {label}", "back")
    failed = []
    with Lock():
        now, then = state(listed()[-1]), state(find(number))
        old, new = now["files"], then["files"]
        for path in sorted(old.keys() - new.keys(), reverse=True):
            if old[path][KIND] == "x":
                continue
            try:
                (os.rmdir if old[path][KIND] == "d" else os.remove)(path)
            except OSError:
                if old[path][KIND] != "d":
                    failed.append(path)
        for path, entry in sorted(new.items()):
            if not differs(old.get(path), entry):
                continue
            try:
                if entry[KIND] == "x":
                    failed.append(path)
                elif entry[KIND] != "d":
                    put(path, entry)
                else:
                    if not os.path.isdir(path):
                        if os.path.lexists(path):
                            os.remove(path)
                        files.own_parents(path)
                        os.mkdir(path)
                    os.chmod(path, entry[MODE])
                    os.chown(path, entry[USER], entry[GROUP])
            except OSError:
                failed.append(path)
    extra, missing = sorted(set(now["packages"]) - set(then["packages"])), sorted(set(then["packages"]) - set(now["packages"]))
    if extra:
        subprocess.run(["apt-get", "remove", "-y", "-o", "DPkg::Lock::Timeout=120", *extra], env={**os.environ, "DEBIAN_FRONTEND": "noninteractive"}, capture_output=True)
    if missing:
        files.install(missing)
    take(f"Went back to {label}", "back")
    present = files.installed()
    return {"count": len(between(old, new)), "failed": names(failed, 20), "programs": [*(set(extra) & present), *(set(missing) - present)], "at": goal["at"]}


def picture(number, person):
    found = sorted(glob.glob(f"{STORE}/pictures/{int(number)}-*.jpg"), key=lambda path: not path.endswith(f"-{person}.jpg"))
    if not found:
        return None
    with open(found[0], "rb") as source:
        return source.read()


def add_picture(number, person, data):
    os.makedirs(f"{STORE}/pictures", exist_ok=True)
    write(f"{STORE}/pictures/{number}-{re.sub(r'[^0-9a-z]', '', person)}.jpg", data)


if __name__ == "__main__":
    os.nice(19)
    print(take(gentle=True) or "")
