# Gives every PC one background that stays, and leaves a picture that someone chose alone.
import base64
import glob
import io
import os
import re
import shlex
import xml.etree.ElementTree as tree

import looks

# The dot marks the background of the PC itself: one picked by hand has the plain path.
DRAWN = f"{looks.LOOK}/walls/./"
FIRST = "/opt/cloudpc/wallpaper.png"
SAVED = f"{looks.HOME}/.config/xfce4/xfconf/xfce-perchannel-xml/xfce4-desktop.xml"
# Marks a profile that got the trash once, so somebody who hides it does not get it again.
TRASH = "cloudpc-trash"
own = {"name": ""}


def names():
    return sorted(os.path.basename(path) for path in glob.glob(f"{DRAWN}*.jpg"))


def use(name):
    """Takes the background that the host picked, unless the PC already has one."""
    last = last_shown()
    kept = os.path.basename(last) if last.startswith(DRAWN) else ""
    own["name"] = next((wall for wall in (kept, f"{name}.jpg") if wall in names()), "")


def free(path):
    gone = path.startswith(f"{looks.LOOK}/walls/") and not os.path.exists(path)
    return gone or path in ("", FIRST) or path.startswith(DRAWN)


def picture(monitor):
    return f"/backdrop/screen0/monitorVNC-{monitor}/workspace0/last-image"


def last_shown():
    text = looks.read(SAVED)
    place = tree.fromstring(re.sub(r"^\s*<\?xml[^>]*\?>", "", text)) if text else ()
    for name in picture(0).strip("/").split("/"):
        place = next((p for p in place if p.get("name") == name), None)
        if place is None:
            return ""
    return place.get("value", "")


def change(monitor, wall):
    yield "xfconf-query", "-c", "xfce4-desktop", "-p", picture(monitor).replace("last-image", "image-style"), "-n", "-t", "int", "-s", "5"
    yield "xfconf-query", "-c", "xfce4-desktop", "-p", picture(monitor), "-n", "-t", "string", "-s", DRAWN + wall


def trash():
    if TRASH not in looks.read(SAVED):
        for name in ("desktop-icons/file-icons/show-trash", TRASH):
            yield "xfconf-query", "-c", "xfce4-desktop", "-p", f"/{name}", "-n", "-t", "bool", "-s", "true"


def begin():
    """Gives the commands that prepare the desktop right before it starts, so nobody sees it change."""
    last, commands = last_shown(), [*trash()]
    if own["name"] and free(last) and last != DRAWN + own["name"]:
        commands += change(0, own["name"])
    return "".join(f"{shlex.join(command)}; " for command in commands)


async def hang(run, parts):
    for monitor, _ in enumerate(parts):
        now = await run("xfconf-query", "-c", "xfce4-desktop", "-p", picture(monitor))
        if own["name"] and now != DRAWN + own["name"] and free(now):
            for command in change(monitor, own["name"]):
                await run(*command)


def shown():
    """Tells which background the PC has: its own one, another of ours by name, or a small copy of somebody's picture."""
    path = last_shown()
    if free(path):
        return {"name": own["name"].removesuffix(".jpg")}
    if path.startswith(f"{looks.LOOK}/walls/"):
        return {"name": os.path.basename(path).removesuffix(".jpg")}
    from PIL import Image

    try:
        with Image.open(path) as source:
            small = source.convert("RGB")
            small.thumbnail((960, 960))
            out = io.BytesIO()
            small.save(out, "JPEG", quality=80)
    except (OSError, ValueError):
        return {"name": own["name"].removesuffix(".jpg")}
    return {"name": "", "picture": base64.b64encode(out.getvalue()).decode()}
