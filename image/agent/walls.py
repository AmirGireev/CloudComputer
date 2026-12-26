# Gives every screen a random background and leaves a picture that someone chose alone.
import glob
import os
import random
import re
import shlex
import xml.etree.ElementTree as tree

import looks

# The dot marks a picture as drawn at random: one picked by hand has the plain path.
DRAWN = f"{looks.LOOK}/walls/./"
FIRST = "/opt/cloudpc/wallpaper.png"
SAVED = f"{looks.HOME}/.config/xfce4/xfconf/xfce-perchannel-xml/xfce4-desktop.xml"
# Marks a profile that got the trash once, so somebody who hides it does not get it again.
TRASH = "cloudpc-trash"
hanging = {}


def names():
    return sorted(os.path.basename(path) for path in glob.glob(f"{DRAWN}*.jpg"))


def free(path):
    gone = path.startswith(f"{looks.LOOK}/walls/") and not os.path.exists(path)
    return gone or path in ("", FIRST) or path.startswith(DRAWN)


def draw(screen, part, last=""):
    used = {*hanging.values(), os.path.basename(last)}
    every = names()
    hanging[screen, part] = random.choice([name for name in every if name not in used] or every)


def take_down(screen, part=None):
    for place in [place for place in hanging if place[0] == screen and part in (None, place[1])]:
        del hanging[place]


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


def begin(screen):
    """Gives the commands that prepare the desktop right before it starts, so nobody sees it change."""
    last, commands = last_shown(), [*trash()]
    if free(last):
        draw(screen, 0, last)
        commands += change(0, hanging[screen, 0])
    return "".join(f"{shlex.join(command)}; " for command in commands)


async def hang(run, screen, parts):
    for monitor, part in enumerate(parts):
        wall, now = hanging.get((screen, part)), await run("xfconf-query", "-c", "xfce4-desktop", "-p", picture(monitor))
        if wall and now != DRAWN + wall and free(now):
            for command in change(monitor, wall):
                await run(*command)
