# Lets the program search in the dock find the files and folders of the PC too.
import hashlib
import os
import re
from urllib.parse import quote

HOME, FOUND = "/home/pc", "/run/cloudpc/found"
MOST, DEEPEST, LOOKED = 400, 6, 20_000
SKIP = {"node_modules", "venv", "__pycache__", "site-packages", "vendor", "target", "dist", "build"}
AFTER = "\u2060"
ICONS = (
    (r"docx?|odt|rtf", "application-vnd.openxmlformats-officedocument.wordprocessingml.document"), (r"xlsx?|ods|csv", "application-vnd.openxmlformats-officedocument.spreadsheetml.sheet"), (r"pptx?|odp", "application-vnd.openxmlformats-officedocument.presentationml.presentation"), (r"pdf", "application-pdf"),
    (r"png|jpe?g|gif|webp|bmp|svg|ico", "image-x-generic"), (r"mp3|wav|ogg|flac|m4a", "audio-x-generic"), (r"mp4|mkv|webm|mov|avi", "video-x-generic"),
    (r"zip|rar|7z|tar|gz|xz|bz2", "package-x-generic"), (r"html?", "text-html"), (r"py|js|ts|jsx|tsx|c|cpp|h|java|cs|go|rs|rb|php|sh|css|json", "text-x-script"),
)


def icon(name, folder):
    end = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    return "folder" if folder else next((known for pattern, known in ICONS if re.fullmatch(pattern, end)), "text-x-generic")


def look(top=HOME):
    items, looked, folders = [], 0, [(top, 1)]
    while folders and looked < LOOKED:
        folder, depth = folders.pop(0)
        try:
            entries = list(os.scandir(folder))
        except OSError:
            continue
        for entry in entries:
            looked += 1
            if entry.name.startswith(".") or entry.name.endswith((".desktop", "~")) or "\n" in entry.name:
                continue
            try:
                inside, changed = entry.is_dir(follow_symlinks=False), entry.stat(follow_symlinks=False).st_mtime
            except OSError:
                continue
            items.append((changed, entry.path, inside))
            if inside and entry.name not in SKIP and depth < DEEPEST:
                folders.append((entry.path, depth + 1))
    return {path: folder for _, path, folder in sorted(items, reverse=True)[:MOST]}


def entry(path, folder, top=HOME):
    name, place = os.path.basename(path), os.path.relpath(os.path.dirname(path), top)
    clean = [text.encode(errors="replace").decode().replace("\\", "\\\\") for text in (name, "Home" if place == "." else place)]
    address = quote(path.encode(errors="surrogateescape"), safe="/").replace("%", "%%")
    return f"[Desktop Entry]\nType=Application\nName={AFTER}{clean[0]}\nComment={clean[1]}\nIcon={icon(name, folder)}\nExec=exo-open file://{address}\nCategories=X-CloudPC-File;\n"


def refresh(known, top=HOME, goal=FOUND):
    os.makedirs(goal, exist_ok=True)
    current = look(top)
    label = lambda path: f"{goal}/file-{hashlib.sha1(path.encode(errors='surrogateescape')).hexdigest()[:16]}.desktop"
    for path in known.keys() - current.keys():
        try:
            os.remove(label(path))
        except FileNotFoundError:
            pass
    for path, folder in current.items():
        if known.get(path) != folder:
            with open(label(path), "w") as out:
                out.write(entry(path, folder, top))
    return current
