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
hanging = {}


def names():
    return sorted(os.path.basename(path) for path in glob.glob(f"{DRAWN}*.jpg"))


def free(path):
    return path in ("", FIRST) or path.startswith(DRAWN)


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


def begin(screen):
    """Gives the commands that hang the picture right before the desktop starts, so nobody sees it change."""
    last = last_shown()
    if not free(last):
        return ""
    draw(screen, 0, last)
    return "".join(f"{shlex.join(command)}; " for command in change(0, hanging[screen, 0]))


async def hang(run, screen, parts):
    for monitor, part in enumerate(parts):
        wall, now = hanging.get((screen, part)), await run("xfconf-query", "-c", "xfce4-desktop", "-p", picture(monitor))
        if wall and now != DRAWN + wall and free(now):
            for command in change(monitor, wall):
                await run(*command)
