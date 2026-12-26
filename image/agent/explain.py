# Says in readable words what is different in each file of a merge.
import base64
import io
import json
import os
import re
import subprocess
import tempfile
import zipfile
from xml.etree import ElementTree

from PIL import Image

import files

PICTURES = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp")
SETTINGS = re.compile(rf"^{files.HOME}/\.|/\.git/")
MOST_FILES, MOST_LINES, MOST_WORDS, MOST_XML = 150, 8, 400_000, 20_000_000


def texts(node, *ends):
    return "".join(part.text or "" for part in node.iter() if part.tag.endswith(ends)).strip()


def number(name):
    return int(re.search(r"(\d+)\.xml$", name)[1])


def cells(archive, names, read):
    shared = [texts(item, "}t") for item in read("xl/sharedStrings.xml")] if "xl/sharedStrings.xml" in names else []
    sheets = sorted((name for name in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", name)), key=number)
    for sheet in sheets:
        before = f"Sheet {number(sheet)}, " if len(sheets) > 1 else ""
        for cell in read(sheet).iter():
            if not cell.tag.endswith("}c"):
                continue
            value = texts(cell, "}v") or texts(cell, "}t")
            if value:
                yield f"{before}{cell.get('r')}: {shared[int(value)] if cell.get('t') == 's' else value}"


def office(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        names, left = archive.namelist(), MOST_XML

        def read(name):
            nonlocal left
            left -= archive.getinfo(name).file_size
            if left < 0:
                raise ValueError("too large")
            return ElementTree.fromstring(archive.read(name))

        if "word/document.xml" in names:
            return [texts(part, "}t") for part in read("word/document.xml").iter() if part.tag.endswith("}p")]
        slides = sorted((name for name in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)), key=number)
        if slides:
            return [f"Slide {number(name)}: {texts(part, '}t')}" for name in slides for part in read(name).iter() if part.tag.endswith("}p") and texts(part, "}t")]
        if "xl/workbook.xml" in names:
            return list(cells(archive, names, read))
        if "content.xml" in names:
            return ["".join(part.itertext()).strip() for part in read("content.xml").iter() if part.tag.endswith(("}p", "}h"))]
    return None


def facts(value, name=""):
    if isinstance(value, (dict, list)) and value:
        inside = value.items() if isinstance(value, dict) else enumerate(value, 1)
        return [line for key, part in inside for line in facts(part, f"{name} › {key}" if name else str(key))]
    shown = {True: "yes", False: "no", None: "nothing"}[value] if value is None or isinstance(value, bool) else "empty" if value in ("", [], {}) else value
    return [f"{name}: {shown}" if name else str(shown)]


def words(data):
    if data is None:
        return []
    if data.startswith(b"PK"):
        try:
            return office(data)
        except (zipfile.BadZipFile, ElementTree.ParseError, KeyError, ValueError, IndexError, TypeError, RuntimeError, NotImplementedError):
            return None
    if not files.is_text(data) or len(data) >= MOST_WORDS:
        return None
    text = data.decode(errors="replace")
    if text.lstrip()[:1] in ("{", "["):
        try:
            return facts(json.loads(text))
        except (ValueError, RecursionError):
            pass
    return text.splitlines()


def between(old, new):
    with tempfile.TemporaryDirectory() as folder:
        for name, lines in (("old", old), ("new", new)):
            with open(f"{folder}/{name}", "w", encoding="utf-8", errors="replace") as out:
                out.writelines(f"{line}\n" for line in lines)
        rows = subprocess.run(["diff", "-a", f"{folder}/old", f"{folder}/new"], capture_output=True).stdout.decode(errors="replace").split("\n")
    return [[row[2:].strip() for row in rows if row.startswith(sign) and row[2:].strip()] for sign in ("< ", "> ")]


def small(data):
    try:
        with Image.open(io.BytesIO(data)) as picture:
            picture.thumbnail((360, 240))
            out = io.BytesIO()
            picture.convert("RGBA").save(out, "WEBP", quality=70)
        return f"data:image/webp;base64,{base64.b64encode(out.getvalue()).decode()}"
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        return None


def side(path, place, old, new):
    seen = {}
    if new is not None:
        info = os.lstat(place)
        seen.update(at=int(info.st_mtime * 1000), size=info.st_size)
        if path.lower().endswith(PICTURES):
            return {**seen, "picture": small(new)}
    before, after = words(old), words(new)
    if before is not None and after is not None:
        less, more = between(before, after)
        seen.update(less=[line[:200] for line in less[:MOST_LINES]], more=[line[:200] for line in more[:MOST_LINES]], removed=len(less), added=len(more))
    return seen


def explained(plan, folder, branch):
    left = MOST_FILES
    for entry in sorted(plan, key=lambda entry: entry["action"] != "conflict"):
        path, theirs = entry["path"], f"{folder}/theirs{entry['path']}"
        entry.pop("ours", None)
        entry.pop("theirs", None)
        if left <= 0 or SETTINGS.search(path):
            continue
        left -= 1
        try:
            now, new = files.content(path), files.content(theirs)
            if entry["action"] == "conflict":
                base = files.base_of(folder, branch, path)
                entry.update(ours=side(path, path, new if base is None else base, now), theirs=side(path, theirs, now if base is None else base, new), isNew=base is None)
            elif entry["action"] == "merge":
                entry["theirs"] = side(path, theirs, files.base_of(folder, branch, path), new)
            else:
                entry["theirs"] = side(path, theirs, now, new)
        except OSError:
            continue
    return plan
