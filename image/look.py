# Draws the window frames and the desktop background.
import os
import sys

from PIL import Image, ImageDraw

SCALE, HEIGHT, RADIUS, GRIP = 8, 34, 11, 5
BAR = {"active": "#f3f1f2", "inactive": "#faf9f9"}
EDGE = {"active": "#d8ced3", "inactive": "#e2dcdf"}
BUTTONS = {"close": "#f25f58", "hide": "#f5bd3e", "maximize": "#3fc451"}
THEME = """active_text_color=#3a3438
inactive_text_color=#a7a0a4
title_shadow_active=false
title_shadow_inactive=false
full_width_title=true
title_alignment=center
title_vertical_offset_active=0
title_vertical_offset_inactive=0
button_offset=8
button_spacing=0
button_layout=CHM|
show_app_icon=false
"""


def corner(width, height, color, right, bottom):
    size = RADIUS * 2 * SCALE
    mask = Image.new("L", (width * SCALE, height * SCALE), 255)
    round_part = Image.new("L", (RADIUS * SCALE, RADIUS * SCALE), 0)
    offset = (-RADIUS * SCALE if right else 0, -RADIUS * SCALE if bottom else 0)
    ImageDraw.Draw(round_part).ellipse((*offset, offset[0] + size, offset[1] + size), fill=255)
    mask.paste(round_part, (0, mask.height - round_part.height if bottom else 0))
    image = Image.new("RGBA", (width, height), color)
    image.putalpha(mask.resize((width, height), Image.LANCZOS).point(lambda a: 255 if a > 127 else 0))
    return image


def rim(size, state, left=False, right=False, bottom=False):
    image = Image.new("RGBA", size, BAR[state])
    draw = ImageDraw.Draw(image)
    if left:
        draw.line((0, 0, 0, size[1]), fill=EDGE[state])
    if right:
        draw.line((size[0] - 1, 0, size[0] - 1, size[1]), fill=EDGE[state])
    if bottom:
        draw.line((0, size[1] - 1, size[0], size[1] - 1), fill=EDGE[state])
    return image


def button(name, state):
    image = Image.new("RGBA", (20 * SCALE, HEIGHT * SCALE), BAR["inactive" if state == "inactive" else "active"])
    draw = ImageDraw.Draw(image)
    x, y, r = image.width / 2, image.height / 2, 6.5 * SCALE
    draw.ellipse((x - r, y - r, x + r, y + r), fill="#d5d1d3" if state == "inactive" else BUTTONS[name])
    if state in ("prelight", "pressed"):
        s, w = 2.6 * SCALE, int(1.3 * SCALE)
        if name == "close":
            draw.line((x - s, y - s, x + s, y + s), fill="#5a1512", width=w)
            draw.line((x - s, y + s, x + s, y - s), fill="#5a1512", width=w)
        else:
            draw.line((x - s, y, x + s, y), fill="#4a3a10", width=w)
            if name == "maximize":
                draw.line((x, y - s, x, y + s), fill="#4a3a10", width=w)
    return image.resize((20, HEIGHT), Image.LANCZOS)


def frames(folder):
    os.makedirs(folder, exist_ok=True)
    for state in ("active", "inactive"):
        def save(image, name):
            image.save(f"{folder}/{name}-{state}.png")
        save(corner(RADIUS, HEIGHT, BAR[state], False, False), "top-left")
        save(corner(RADIUS, HEIGHT, BAR[state], True, False), "top-right")
        for part in range(1, 6):
            save(Image.new("RGBA", (8, HEIGHT), BAR[state]), f"title-{part}")
        save(rim((GRIP, 8), state, left=True), "left")
        save(rim((GRIP, 8), state, right=True), "right")
        save(rim((8, GRIP), state, bottom=True), "bottom")
        save(rim((GRIP * 6, GRIP), state, left=True, bottom=True), "bottom-left")
        save(rim((GRIP * 6, GRIP), state, right=True, bottom=True), "bottom-right")
    for name in BUTTONS:
        for state in ("active", "inactive", "prelight", "pressed"):
            image = button(name, state)
            image.save(f"{folder}/{name}-{state}.png")
            if name == "maximize":
                image.save(f"{folder}/maximize-toggled-{state}.png")
    with open(f"{folder}/themerc", "w") as out:
        out.write(THEME)


def gradient(size, stops):
    strip = Image.new("RGB", (1, size[1]))
    colors = [(at, tuple(int(color[i:i + 2], 16) for i in (1, 3, 5))) for at, color in stops]
    for y in range(size[1]):
        t = y / (size[1] - 1)
        low = max((c for c in colors if c[0] <= t), key=lambda c: c[0])
        high = min((c for c in colors if c[0] >= t), key=lambda c: c[0])
        part = (t - low[0]) / (high[0] - low[0]) if high[0] > low[0] else 0
        strip.putpixel((0, y), tuple(round(a + (b - a) * part) for a, b in zip(low[1], high[1])))
    return strip.resize(size)


def hills(image, heights, colors):
    w, h = image.size
    step = w / (len(heights) - 1)
    points = []
    for index in range(len(heights) - 1):
        for part in range(40):
            t = part / 40
            smooth = t * t * (3 - 2 * t)
            points.append(((index + t) * step, (heights[index] + (heights[index + 1] - heights[index]) * smooth) * h))
    points += [(w, heights[-1] * h), (w, h), (0, h)]
    mask = Image.new("L", image.size, 0)
    ImageDraw.Draw(mask).polygon(points, fill=255)
    top = min(heights)
    image.paste(gradient(image.size, [(0, colors[0]), (top, colors[0]), (1, colors[1])]), (0, 0), mask)


def background(path):
    image = gradient((5120, 3200), [(0, "#51356f"), (0.45, "#c2577c"), (0.75, "#f6a56f"), (1, "#f6a56f")])
    ImageDraw.Draw(image).ellipse((3390, 1350, 3890, 1850), fill="#ffe2b0")
    hills(image, [0.64, 0.545, 0.6, 0.555, 0.585, 0.5], ["#a5476f", "#7a3565"])
    hills(image, [0.7, 0.745, 0.64, 0.73, 0.655, 0.67], ["#6d2f60", "#4a2352"])
    hills(image, [0.82, 0.755, 0.83, 0.77, 0.83], ["#3b1d48", "#211233"])
    image.resize((2560, 1600), Image.LANCZOS).save(path, optimize=True)


frames(sys.argv[1])
background(sys.argv[2])
