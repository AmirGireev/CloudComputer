# Draws the desktop background with paths that fork and meet again.
import sys

from PIL import Image, ImageDraw

W, H, S = 2560, 1600, 2
image = Image.new("RGB", (W * S, H * S), "#1f4b5c")
draw = ImageDraw.Draw(image)


def path(start, fork, lane, back, color, width):
    points = [(-50, start), (fork, start)]
    for step in range(41):
        t = step / 40
        points.append((fork + 260 * t, start + (lane - start) * t * t * (3 - 2 * t)))
    if back:
        points.append((back, lane))
        for step in range(41):
            t = step / 40
            points.append((back + 260 * t, lane + (start - lane) * t * t * (3 - 2 * t)))
    points.append((W + 50, points[-1][1]))
    scaled = [(x * S, y * S) for x, y in points]
    draw.line(scaled, fill=color, width=width * S, joint="curve")
    for x, y in scaled:
        r = width * S / 2
        draw.ellipse((x - r, y - r, x + r, y + r), fill=color)


path(1040, 300, 640, 1500, "#2b6072", 58)
path(1040, 760, 1330, 1900, "#2b6072", 58)
path(1040, 1250, 860, 0, "#357086", 58)
path(1040, 9000, 1040, 0, "#e8a33d", 58)
image.resize((W, H), Image.LANCZOS).save(sys.argv[1], optimize=True)
