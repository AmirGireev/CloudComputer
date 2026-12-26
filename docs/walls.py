# Paints the desktop backgrounds: py docs/walls.py [name ...]
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

W, H = 2560, 1600
OUT, SMALL = (os.path.join(os.path.dirname(__file__), place) for place in ("../image/agent/look/walls", "../web/public/walls"))
Y, X = np.mgrid[0:H, 0:W].astype(np.float32) / H
WIDE = W / H
PIXEL = 1 / H


def rgb(text):
    return np.array([int(text[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255


def smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def ramp(value, *stops):
    places = [at for at, _ in stops]
    colors = np.array([rgb(color) for _, color in stops])
    return np.stack([np.interp(value, places, colors[:, c]) for c in range(3)], -1).astype(np.float32)


def lay(image, color, mask):
    color = rgb(color) if isinstance(color, str) else color
    image += (color - image) * mask[..., None]


def glow(image, color, mask):
    image += (1 - image) * rgb(color) * mask[..., None]


def clouds(seed, across, down=None, rounds=5, fade=0.5):
    rng, total, size, out = np.random.default_rng(seed), 0, 1, 0
    down = down or max(2, round(across / WIDE))
    for _ in range(rounds):
        cells = rng.random((down + 3, across + 3), np.float32)
        step = Image.fromarray(cells).resize((W, H), Image.BICUBIC, box=(1, 1, across + 1, down + 1))
        out, total = out + np.asarray(step) * size, total + size
        across, down, size = min(across * 2, W), min(down * 2, H), size * fade
    return out / total


def line(seed, bumps, rounds=5, fade=0.5):
    rng, at, out, total, size = np.random.default_rng(seed), np.arange(W) / W, 0, 0, 1
    for _ in range(rounds):
        dots = rng.random(int(bumps) + 3)
        place = at * bumps
        low, part = place.astype(int), place % 1
        part = part * part * (3 - 2 * part)
        out, total = out + (dots[low] * (1 - part) + dots[low + 1] * part) * size, total + size
        bumps, size = bumps * 2, size * fade
    return (out / total).astype(np.float32)


def below(edge, soft=PIXEL * 1.5):
    return smooth(-soft / 2, soft / 2, Y - edge)


def disc(x, y, radius, soft=PIXEL * 2):
    return smooth(radius + soft / 2, radius - soft / 2, np.hypot(X - x, Y - y))


def soften(mask, size):
    small = Image.fromarray(mask.astype(np.float32)).resize((W // size, H // size), Image.BOX)
    return np.asarray(small.resize((W, H), Image.BICUBIC))


def stars(image, seed, count, low=1.0):
    rng = np.random.default_rng(seed)
    for _ in range(count):
        x, y, size = int(rng.integers(2, W - 3)), int(rng.random() ** 1.3 * low * H), rng.random() ** 6
        light = 0.25 + 0.75 * rng.random()
        r = 1 if size < 0.4 else 2
        yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
        spot = np.exp(-(xx ** 2 + yy ** 2) / (0.35 + size)) * light
        part = image[max(0, y - r):y + r + 1, x - r:x + r + 1]
        part += (1 - part) * spot[-part.shape[0]:, :, None]


def pines(seed, base, tall, count):
    rng, edge, at = np.random.default_rng(seed), np.full(W, base, np.float32), np.arange(W) / H
    for _ in range(count):
        middle, high = rng.random() * WIDE, tall * (0.45 + 0.55 * rng.random())
        for step in range(9):
            top = base - high * (1 - step / 9.5)
            half = high * (0.035 + 0.021 * step) * (0.85 + 0.3 * rng.random())
            slope = np.abs(at - middle) / half
            edge = np.where(slope < 1, np.minimum(edge, top + slope * high * 0.17), edge)
        edge = np.where(np.abs(at - middle) < high * 0.012, np.minimum(edge, base - high), edge)
    return edge


def curve(points, closed=True, steps=24):
    dots = np.array(points, np.float32)
    dots = np.concatenate([dots[-1:], dots, dots[:2]]) if closed else np.concatenate([dots[:1], dots, dots[-1:]])
    part = (np.arange(steps) / steps)[:, None]
    return np.concatenate([
        0.5 * (2 * b + (c - a) * part + (2 * a - 5 * b + 4 * c - d) * part ** 2 + (3 * b - a - 3 * c + d) * part ** 3)
        for a, b, c, d in zip(dots, dots[1:], dots[2:], dots[3:])
    ])


def shape(points, smoothed=True):
    small = Image.new("L", (W * 2, H * 2))
    ImageDraw.Draw(small).polygon([(x * H * 2, y * H * 2) for x, y in (curve(points) if smoothed else points)], fill=255)
    return np.asarray(small.resize((W, H), Image.BOX), np.float32) / 255


def aurora():
    shore = 0.735
    image = ramp(Y, (0, "#070b2b"), (0.4, "#10264f"), (shore, "#1f5a6b"), (1, "#1f5a6b"))
    stars(image, 4, 900, 0.7)
    for seed, height, reach, swing, power, low, high in ((3, 0.60, 0.42, 0.30, 0.95, "#3df5a0", "#7b4dff"), (11, 0.47, 0.34, 0.26, 0.75, "#2fe6c4", "#c04dff"), (19, 0.66, 0.20, 0.16, 0.5, "#9dff8a", "#2fb8e6")):
        base = height + (line(seed, 3, 3) - 0.5) * swing
        rays = 0.45 + 0.75 * line(seed + 1, 46, 3) ** 1.4
        long = reach * (0.55 + 0.9 * line(seed + 2, 7, 3))
        up = (base - Y) / long
        light = np.where(up > 0, np.exp(-up.clip(0) * 2.6), np.exp(up.clip(-9, 0) * 26)) * rays * power * (0.35 + 1.0 * line(seed + 5, 4, 2))
        light *= smooth(1.25, 0.55, up)
        part = np.clip(up, 0, 1)[..., None]
        color = rgb(low) * (1 - part) + rgb(high) * part
        image += (1 - image) * color * np.clip(light, 0, 1)[..., None]
    far = shore - 0.02 - line(8, 6, 5) * 0.11
    lay(image, "#0d2c42", below(far))
    lay(image, "#04121f", below(pines(5, shore, 0.17, 150)))
    row = int(shore * H)
    deep = H - row
    wave = ((clouds(9, 10, 90, 3) - 0.5) * 70)[row:] * np.linspace(0.15, 1, deep)[:, None]
    source = np.clip(row - 1 - np.arange(deep)[:, None] * 1.35 + wave, 0, row - 1).astype(int)
    side = np.clip(np.arange(W)[None] + wave * 0.35, 0, W - 1).astype(int)
    image[row:] = image[source, side] * np.linspace(0.8, 0.5, deep)[:, None, None] + rgb("#061525") * 0.3
    glow(image, "#8fe8d8", np.exp(-np.abs(Y - shore) * 260) * 0.35)
    return image


def dunes():
    image = ramp(Y, (0, "#1f6f86"), (0.3, "#7fb7ac"), (0.52, "#f8d9a0"), (1, "#f8d9a0"))
    glow(image, "#fff0c4", np.exp(-np.hypot(X - 1.18, Y - 0.40) * 5) * 0.7)
    lay(image, "#fffbe6", disc(1.18, 0.40, 0.052))
    at = np.arange(W) / H
    for number, (top, light, dark, reach, tops) in enumerate((
        (0.565, "#efc184", "#c98d66", 0.16, ((0.22, 0.05, 0.22), (0.78, 0.035, 0.20), (1.42, 0.05, 0.24))),
        (0.68, "#ecac62", "#b0654b", 0.22, ((0.50, 0.10, 0.30), (1.22, 0.075, 0.26))),
        (0.86, "#e48a40", "#8a3d3d", 0.34, ((0.14, 0.15, 0.36), (0.98, 0.20, 0.42))),
        (1.06, "#d3692b", "#5b2234", 0.42, ((0.58, 0.20, 0.44), (1.56, 0.26, 0.40))),
    )):
        crest = np.full(W, top, np.float32) - 0.012 * np.sin(at * 4 + number)
        for place, high, wide in tops:
            crest -= high * np.exp(-((at - place) / (wide * np.where(at < place, 0.62, 0.40))) ** 2)
        depth, dark_side = np.clip(Y - crest, 0, 1), np.zeros((H, W), np.float32)
        for index, (place, high, wide) in enumerate(tops):
            down = Y - crest[min(W - 1, int(place * H))]
            fold = place + down * (0.10 + 0.25 * (index % 2)) + 0.045 * np.sin(down * 13 + number) * smooth(0, 0.12, down)
            past = X - fold
            dark_side = np.maximum(dark_side, smooth(-0.0015, 0.003 + 0.05 * smooth(0.05, 0.4, down), past) * np.exp(-np.maximum(past, 0) / reach) * smooth(-0.03, 0.0, down))
        ripple = np.sin(depth * (420 - number * 80) + clouds(90 + number, 5, 4, 3) * 34)
        color = rgb(light) * (1 + ripple * (0.010 + 0.008 * number) * (1 - dark_side) * smooth(0.01, 0.08, depth))[..., None]
        color = color + (rgb("#fff0c8") - color) * (np.exp(-depth * 60) * 0.4)[..., None]
        color = color + (rgb(dark) - color) * dark_side[..., None]
        lay(image, color * (1 - smooth(0.05, 0.5, depth) * 0.25)[..., None], below(crest))
    return image


def shore():
    bend = clouds(41, 3, 2, 3) - 0.5
    way = (X - 0.98) * 0.80 + (Y - 0.5) * 0.42 + bend * 0.36
    image = ramp(way, (-0.95, "#06376b"), (-0.5, "#0a6d9e"), (-0.2, "#17a8b8"), (-0.04, "#7fdccb"), (0.0, "#c9efdc"))
    lines = 1 - np.abs(clouds(43, 26, 17, 2) * 2 - 1)
    more = 1 - np.abs(clouds(44, 34, 22, 2) * 2 - 1)
    glow(image, "#d8fff2", smooth(0.86, 1.0, lines * 0.6 + more * 0.4) * smooth(-0.65, -0.08, way) * 0.45)
    sand = ramp(way, (0, "#c9a878"), (0.05, "#dcbc8a"), (0.09, "#efd6a8"), (0.6, "#f6e3bd"))
    grain = np.random.default_rng(5).random((H, W), np.float32) - 0.5
    sand += ((clouds(47, 20, 12, 5) - 0.5) * 0.09 + grain * 0.02)[..., None]
    fray = (clouds(48, 34, 22, 4) - 0.5) * 0.05
    lay(image, sand, smooth(-0.002, 0.002, way + fray * 0.5))
    for place, wide, power, seed in ((0.0, 0.016, 1.0, 50), (-0.085, 0.012, 0.85, 51), (-0.19, 0.008, 0.55, 52)):
        gap = way + fray * (0.5 if place == 0 else 1.1) - place
        holes = clouds(seed, 90, 56, 3)
        front = smooth(0.0, -0.003, gap)
        gap = gap.clip(-1, 0)
        body = np.exp(gap / wide * 0.9) * front
        lace = smooth(0.50, 0.42, holes) * np.exp(gap / (wide * 3.2)) * front
        lay(image, "#ffffff", np.clip(body + lace * 0.7, 0, 1) * power)
    rng = np.random.default_rng(12)
    for x, y, one, two in ((1.33, 0.20, "#e6483d", "#ffffff"), (1.49, 0.42, "#f4b52e", "#ffffff"), (1.20, 0.74, "#1f7fc4", "#ffffff"), (1.36, 0.66, "#e6483d", "#ffd9a8"), (1.50, 0.86, "#26977c", "#ffffff"), (1.09, 0.95, "#f4b52e", "#fff3d0")):
        lay(image, "#6b4a34", soften(disc(x + 0.022, y + 0.026, 0.036), 6) * 0.42)
        towel = rng.random() * 3
        across, along = (X - x - 0.05) * np.cos(towel) + (Y - y + 0.04) * np.sin(towel), -(X - x - 0.05) * np.sin(towel) + (Y - y + 0.04) * np.cos(towel)
        lay(image, two if two != "#ffffff" else "#7fd0d8", smooth(0.0005, -0.0005, np.maximum(np.abs(across) - 0.011, np.abs(along) - 0.026)))
        around = np.arctan2(Y - y, X - x)
        stripe = smooth(-0.06, 0.06, np.sin(around * 5 + towel))
        shade = 1 - 0.16 * smooth(-0.03, 0.03, (X - x) + (Y - y))
        color = (rgb(one) * (1 - stripe[..., None]) + rgb(two) * stripe[..., None]) * shade[..., None]
        lay(image, color, disc(x, y, 0.036))
        lay(image, "#ffffff", disc(x, y, 0.004))
    return image


def ridges():
    image = ramp(Y, (0, "#3f7f93"), (0.28, "#a9cfc4"), (0.5, "#fbe9c6"), (1, "#fbe9c6"))
    glow(image, "#fff3cf", np.exp(-np.hypot(X - 0.52, Y - 0.34) * 4.2) * 0.75)
    lay(image, "#fffdf0", disc(0.52, 0.34, 0.06))
    layers = (("#a8cdc4", "#e9e6cc", 0.42, 0.15, 5), ("#7fb3b1", "#cfe0cd", 0.52, 0.18, 4), ("#4f8f97", "#a9cdc2", 0.62, 0.19, 4), ("#2c6877", "#74aaa9", 0.74, 0.21, 3), ("#174657", "#3c7a82", 0.87, 0.22, 3))
    for number, (color, mist, top, rise, bumps) in enumerate(layers):
        seed = 120 + number * 5
        edge = top - (1 - np.abs(line(seed, bumps, 6, 0.48) * 2 - 1)) ** 1.5 * rise + 0.03
        even = np.asarray(Image.fromarray(edge[None]).resize((9, 1), Image.BOX).resize((W, 1), Image.BICUBIC))[0]
        depth = np.clip((Y - even) / (rise * 1.1), 0, 1)
        lay(image, ramp(depth, (0, color), (0.25, color), (1, mist)), below(edge))
    lay(image, "#0b2b38", below(pines(140, 1.02, 0.20, 70) + 0.0))
    lay(image, "#0b2b38", below(1.0 - line(141, 4, 3) * 0.05))
    return image


def city():
    image = ramp(Y, (0, "#141040"), (0.35, "#4b1f73"), (0.62, "#c23a7d"), (0.8, "#ff8a5c"), (1, "#ff8a5c"))
    stars(image, 9, 260, 0.35)
    glow(image, "#ffb3a0", np.exp(-np.maximum(np.hypot(X - 0.98, Y - 0.36) - 0.19, 0) * 7) * 0.5)
    lay(image, ramp(Y, (0.17, "#fff0cf"), (0.55, "#ff9d86")), disc(0.98, 0.36, 0.19))
    water = 0.84
    for number, (low, high, narrow, wide, body, lamp, share) in enumerate((
        (0.12, 0.34, 0.03, 0.07, "#8a2f7c", "#ffb27a", 0.10), (0.14, 0.44, 0.04, 0.09, "#4d1f66", "#ffc766", 0.22), (0.06, 0.34, 0.06, 0.13, "#1f1245", "#ffd873", 0.32),
    )):
        rng, at = np.random.default_rng(200 + number), -0.02
        while at < WIDE:
            size, tall = narrow + (wide - narrow) * rng.random(), low + (high - low) * rng.random() ** 1.6
            left, right, top = int(at * H), int((at + size) * H), int((water - tall) * H)
            a, b, bottom = max(left, 0), min(right, W), int(water * H)
            if b > a:
                image[top:bottom, a:b] = rgb(body)
                kind = rng.random()
                if kind < 0.3:
                    mid, up = (left + right) // 2, int(tall * H * 0.16)
                    image[max(0, top - up):top, max(0, mid - 2):max(0, mid + 2)] = rgb(body)
                elif kind < 0.55:
                    inset = (right - left) // 5
                    image[top - 26 - number * 8:top, max(0, left + inset):max(0, min(W, right - inset))] = rgb(body)
                pane, gap, high_pane = 7 + number * 4, 8 + number * 5, 10 + number * 5
                for y in range(top + gap + 6, bottom - gap, high_pane + gap):
                    for x in range(left + gap, right - pane - gap // 2, pane + gap):
                        if rng.random() < share and 0 <= x < W - pane:
                            image[y:y + high_pane, x:x + pane] = rgb(lamp) * (0.72 + 0.28 * rng.random())
            at += size + 0.004 * rng.random()
    row = int(water * H)
    deep = H - row
    shake = ((clouds(210, 12, 140, 2) - 0.5) * 60)[row:] * np.linspace(0.2, 1.4, deep)[:, None]
    source = np.clip(row - 1 - np.arange(deep)[:, None] * 2.1 + shake, 0, row - 1).astype(int)
    image[row:] = image[source, np.clip(np.arange(W)[None] + shake * 0.12, 0, W - 1).astype(int)] * 0.66 + rgb("#1a0f3d") * 0.22
    return image


def forest():
    image = ramp(Y, (0, "#d9f08a"), (0.45, "#eef7b0"), (0.8, "#8fc25a"), (1, "#5f9c40"))
    glow(image, "#fffbd0", np.exp(-np.hypot((X - 0.95) * 0.8, Y - 0.22) * 3.4) * 0.9)
    tones = ("#a9cf6d", "#7fb356", "#4f8c46", "#2a6239", "#123a2a")
    for number, color in enumerate(tones):
        rng = np.random.default_rng(400 + number)
        ground = 0.70 + number * 0.055 - line(410 + number, 4, 4) * 0.05
        size = 0.007 + 0.0085 * number ** 1.25
        count = (17, 12, 8, 5, 4)[number]
        for index in range(count):
            place = (index + 0.15 + 0.7 * rng.random()) / count * WIDE
            if number == 4 and 0.62 < place < 1.12:
                continue
            bend = (rng.random() - 0.5) * 0.05
            middle = place + bend * (Y - 0.5) + 0.004 * np.sin(Y * 9 + index)
            thick = size * (0.75 + 0.5 * rng.random()) * (0.85 + 0.25 * Y + 0.9 * np.exp((Y - ground[min(W - 1, int(place * H))]) * 26).clip(0, 1.2))
            trunk = smooth(PIXEL, -PIXEL, np.abs(X - middle) - thick) * smooth(0.02, -0.02, Y - ground - 0.02)
            lay(image, color, trunk)
            if number > 1:
                lit = smooth(0.2, 1.0, (X - middle) / thick * (1 if place < 0.95 else -1)) * trunk
                lay(image, "#d8ea7a", lit * (0.30 - 0.03 * number))
        leaves = clouds(420 + number, 14 - number * 2, 9 - number, 6, 0.62)
        crown = smooth(0.0, 0.02, leaves - 0.40 - (Y - 0.02 - 0.035 * number) * (1.9 - 0.16 * number) - 0.16 * np.exp(-((X - 0.9) / 0.34) ** 2) * (number > 1))
        lay(image, color, crown)
        tuft = line(430 + number, 150 - number * 20, 2, 0.6) * (0.012 + 0.012 * number)
        lay(image, color, below(ground - tuft))
        if number < 4:
            angle = np.arctan2(X - 0.95, Y + 0.25)
            beam = smooth(0.50, 0.85, np.interp(angle, np.linspace(-1.6, 1.6, 90), np.random.default_rng(440 + number).random(90)).astype(np.float32))
            glow(image, "#fff6b8", beam * smooth(1.0, 0.2, Y) * 0.17)
    return image


def balloons():
    image = ramp(Y, (0, "#1c62c4"), (0.45, "#5fb0ea"), (0.8, "#cdeaf5"), (1, "#fdeedd"))
    def bank(seed, top, across, light, dark, power):
        puffs = clouds(seed, across, max(3, across // 2), 7, 0.55)
        body = puffs - 0.5 + (Y - top) * 1.25
        lift = np.roll(puffs, (26, 34), (0, 1))
        shade = np.clip((puffs - lift) * 3.6 + 0.62 - (Y - top) * 0.5, 0, 1)[..., None]
        lay(image, rgb(dark) * (1 - shade) + rgb(light) * shade, smooth(0, 0.10, body) * power)
    def balloon(x, y, r, colors, turn=0.0):
        up = (Y - y) / r
        half = np.where(up < 0.12, np.sqrt(np.clip(1 - (up - 0.12) ** 2 / 1.25, 0, 1)), np.clip(1 - ((up - 0.12).clip(0) / 1.33) ** 1.75, 0, 1) * 0.90 + 0.10) * r
        inside = smooth(PIXEL * 1.5, -PIXEL * 1.5, np.abs(X - x) - half) * (up > -0.998) * smooth(1.42, 1.41, up)
        side = np.clip((X - x) / np.maximum(half, 1e-4), -1, 1)
        slice_ = np.floor((np.arcsin(side) / np.pi + 0.5) * 10 + turn).astype(int) % len(colors)
        color = np.array([rgb(c) for c in colors])[slice_]
        zig = (np.abs(((np.arcsin(side) / np.pi * 10) % 1) - 0.5) * 0.24)
        belt = smooth(0.01, -0.01, np.abs(up - 0.22 - zig + 0.06) - 0.07)
        color = color + (rgb(colors[-1]) - color) * belt[..., None]
        light = np.clip(0.80 - side * 0.30 - up * 0.10 + 0.12 * np.sqrt(1 - side ** 2), 0, 1.15)
        lay(image, np.clip(color * light[..., None], 0, 1), inside)
        for s in (-1, 1):
            rope = smooth(PIXEL * 1.6, 0, np.abs(X - x - s * r * (0.095 - (up - 1.4) * 0.05))) * (up > 1.4) * (up < 1.66)
            lay(image, "#4a3226", rope * 0.9)
        basket = smooth(PIXEL, -PIXEL, np.maximum(np.abs(X - x) - r * 0.105, np.abs(up - 1.75) * r - r * 0.10))
        lay(image, rgb("#8a5a34") * np.clip(1.0 - (X - x) / r * 2.5, 0.6, 1.2)[..., None], basket)
    bank(600, 0.72, 6, "#ffffff", "#a9cbe6", 0.75)
    balloon(0.52, 0.52, 0.045, ("#ffffff", "#e4572e", "#17375e"))
    balloon(1.40, 0.56, 0.060, ("#f7b32b", "#2d9c8f", "#fff4dc"), 0.5)
    bank(607, 0.86, 5, "#ffffff", "#9fbfe0", 0.95)
    balloon(1.02, 0.33, 0.165, ("#e63946", "#ffd166", "#f4722b", "#fff1d6"), 0.3)
    balloon(0.70, 0.24, 0.085, ("#6a4fc4", "#f5a3c7", "#fff1f6"))
    bank(613, 1.02, 4, "#fffaf2", "#a5bbdc", 1.0)
    return image


def swim(image, x, y, long, lean, back, belly, seed):
    u, v = ((X - x) * np.cos(lean) + (Y - y) * np.sin(lean)) / long, (-(X - x) * np.sin(lean) + (Y - y) * np.cos(lean)) / long
    place = lambda points: [(x + (a * np.cos(lean) - b * np.sin(lean)) * long, y + (a * np.sin(lean) + b * np.cos(lean)) * long) for a, b in points]
    mottle = clouds(seed, 40, 26, 4) - 0.5
    fin = lambda points, color, power: lay(image, rgb(color) * (1 + mottle * 0.5)[..., None], shape(place(points)) * power)
    fin(((0.30, 0.06), (0.36, 0.05), (0.44, 0.13), (0.50, 0.22), (0.49, 0.25), (0.42, 0.20), (0.34, 0.13)), "#0f3d63", 0.9)
    fin(((0.93, -0.080), (0.975, -0.105), (1.005, -0.160), (1.06, -0.225), (1.145, -0.272), (1.120, -0.200), (1.105, -0.150), (1.085, -0.105), (1.045, -0.070), (0.98, -0.060)), back, 1)
    fin(((0.93, -0.080), (0.99, -0.092), (1.06, -0.098), (1.14, -0.072), (1.225, -0.005), (1.150, -0.018), (1.105, -0.030), (1.065, -0.052), (1.02, -0.056), (0.97, -0.060)), "#174f78", 1)
    top = ((0.0, 0.0), (0.02, -0.035), (0.09, -0.066), (0.20, -0.088), (0.34, -0.102), (0.48, -0.104), (0.60, -0.103), (0.635, -0.122), (0.665, -0.128), (0.67, -0.105), (0.78, -0.094), (0.90, -0.084), (1.0, -0.082))
    low = ((1.0, -0.062), (0.90, -0.048), (0.78, -0.022), (0.64, 0.022), (0.50, 0.066), (0.36, 0.094), (0.22, 0.100), (0.10, 0.080), (0.03, 0.045))
    body = shape(place(top + low))
    edge = lambda points: np.interp(u, *np.array(sorted(points)).T).astype(np.float32)
    high, deep = edge(top[:7] + top[10:]), edge(low + ((0.0, 0.0),))
    across = np.clip((v - high) / np.maximum(deep - high, 1e-3), 0, 1)
    jaw = 0.60 - 0.10 * smooth(0.0, 0.25, u) + 0.24 * smooth(0.42, 0.95, u)
    color = ramp(across, (0, "#4f9dbb"), (0.10, "#2d6f97"), (0.45, back), (1, back)) * (1 + mottle * 0.45)[..., None]
    under = ramp(across, (0.4, belly), (0.8, belly), (1, "#5d8fae"))
    pleats = 0.5 + 0.5 * np.sin((across - jaw) * 72)
    under *= (1 - 0.30 * smooth(0.55, 0.9, pleats) * smooth(0.56, 0.40, u) * smooth(jaw + 0.01, jaw + 0.06, across))[..., None]
    color += (under - color) * smooth(-0.012, 0.03, across - jaw + mottle * 0.10)[..., None]
    lay(image, color, body)
    lay(image, "#082740", np.exp(-np.abs(across - jaw) * 60) * smooth(0.27, 0.2, u) * body * 0.8)
    eye = np.hypot(u - 0.215, (v - 0.018) * 1.25)
    lay(image, "#6fa9c2", smooth(0.0105, 0.0085, eye) * body * 0.6)
    lay(image, "#04121f", smooth(0.0075, 0.006, eye))
    lay(image, "#ffffff", smooth(0.0022, 0.0014, np.hypot(u - 0.213, v - 0.0155)))
    net = 1 - np.abs(clouds(seed + 3, 34, 20, 2) * 2 - 1)
    glow(image, "#c9fbff", smooth(0.86, 0.99, net) * smooth(0.40, 0.0, across) * body * 0.3)
    fin(((0.255, 0.050), (0.315, 0.040), (0.36, 0.085), (0.385, 0.165), (0.400, 0.245), (0.418, 0.325), (0.360, 0.268), (0.312, 0.190), (0.272, 0.110)), "#1c5880", 1)
    lay(image, "#8cc3d6", np.clip(shape(place(((0.262, 0.060), (0.282, 0.105), (0.313, 0.185), (0.360, 0.262), (0.408, 0.316), (0.366, 0.256), (0.325, 0.185), (0.296, 0.105)))), 0, 1) * 0.55)


def whale():
    image = ramp(Y, (0, "#8ff0e6"), (0.10, "#3fc4d4"), (0.34, "#1583b4"), (0.68, "#0b4582"), (1, "#071f4d"))
    glow(image, "#e6fff4", np.exp(-np.hypot((X - 1.02) * 0.75, Y + 0.02) * 4.4) * 0.8)
    angle = np.arctan2(X - 1.02, Y + 0.42)
    for seed, bands, power in ((700, 70, 0.34), (701, 130, 0.20)):
        beam = np.interp(angle, np.linspace(-1.5, 1.5, bands), np.random.default_rng(seed).random(bands)).astype(np.float32)
        glow(image, "#bff8f0", smooth(0.45, 1.0, beam) * smooth(0.95, 0.0, Y) ** 1.5 * power * np.exp(-np.abs(angle) * 0.9))
    net = 1 - np.abs(clouds(702, 22, 60, 3) * 2 - 1)
    glow(image, "#ffffff", smooth(0.80, 0.98, net) * smooth(0.13, 0.0, Y) * 0.7)
    at = np.arange(W) / H
    lay(image, "#0c4a80", below(0.90 - line(710, 5, 5) * 0.16) * 0.55)
    rng = np.random.default_rng(715)
    for _ in range(130):
        a = rng.random() * 6.28
        x, y, s = 0.30 + np.cos(a) * 0.17 * rng.random() ** 0.6, 0.27 + np.sin(a) * 0.065 * rng.random() ** 0.6, 0.0045 + 0.004 * rng.random()
        far, tilt = (X - x) / s, (Y - y) / s + (X - x) / s * 0.18
        fish = np.maximum(smooth(1.05, 0.95, np.hypot(far / 2.1, tilt / 0.75)), smooth(1.05, 0.95, np.abs(tilt) / np.clip((far - 1.5) * 0.65, 0.01, 1)) * (far > 1.5) * (far < 3.0))
        lay(image, "#d5fbf5" if rng.random() < 0.3 else "#0f5f92", fish * 0.75)
    swim(image, 0.98, 0.665, 0.36, -0.10, "#1f6288", "#a9d3dc", 730)
    swim(image, 0.36, 0.475, 0.92, -0.13, "#133f63", "#d3e9e6", 720)
    for x, y, count in ((0.40, 0.42, 26), (0.17, 0.80, 16), (1.36, 0.60, 14)):
        for index in range(count):
            r = 0.0022 + 0.0075 * rng.random() ** 2
            bx, by = x + (rng.random() - 0.5) * 0.05 * (1 + index / 8), y - index * 0.42 / count * rng.random()
            away = np.hypot(X - bx, Y - by)
            glow(image, "#d9fffb", smooth(PIXEL, -PIXEL, np.abs(away - r) - r * 0.12) * 0.7 + smooth(r, 0, away) * 0.12)
            glow(image, "#ffffff", smooth(r * 0.35, 0, np.hypot(X - bx + r * 0.35, Y - by + r * 0.35)) * 0.9)
    lay(image, "#072a57", below(0.965 - line(711, 4, 6) * 0.13))
    for index in range(34):
        root = rng.random() * WIDE
        if 0.45 < root < 1.12:
            continue
        high, lean, wide = 0.10 + 0.26 * rng.random(), (rng.random() - 0.5) * 0.10, 0.005 + 0.004 * rng.random()
        up = np.clip((1.0 - Y) / high, 0, 1)
        middle = root + lean * up + 0.012 * np.sin(up * 9 + index)
        leaf = np.abs(np.sin(up * 26 + index)) * wide * 1.7
        lay(image, ("#05234a", "#0a3a5c", "#0d4d61")[index % 3], smooth(PIXEL, -PIXEL, np.abs(X - middle) - (wide * 0.4 + leaf) * np.sqrt(1 - up)) * (Y > 1.0 - high))
    lay(image, "#041a3b", below(1.0 - line(712, 6, 6) * 0.09))
    return image


def village():
    image = ramp(Y, (0, "#0b1440"), (0.30, "#1d3273"), (0.52, "#4b5fa3"), (0.66, "#8f93c4"), (1, "#8f93c4"))
    stars(image, 31, 1100, 0.55)
    glow(image, "#cfdcff", np.exp(-np.hypot(X - 1.27, Y - 0.17) * 6) * 0.6)
    lay(image, "#fbf6e3", disc(1.27, 0.17, 0.045))
    for number, (snow, rock, top, rise, bumps) in enumerate((("#9aa8d6", "#5a6bad", 0.56, 0.24, 4), ("#b4c0e4", "#4d5fa0", 0.63, 0.20, 5))):
        crest = lambda move: top - np.roll((1 - np.abs(line(800 + number * 5, bumps, 7, 0.5) * 2 - 1)) ** 1.6, move) * rise + 0.05
        edge = crest(0)
        depth, rough = Y - edge, clouds(806 + number, 26, 18, 5) - 0.5
        even = np.asarray(Image.fromarray(edge[None]).resize((40, 1), Image.BOX).resize((W, 1), Image.BICUBIC))[0]
        steep = np.gradient(even) * H
        side = np.interp(X + depth * 0.45 + rough * 0.10, np.arange(W) / H, steep).astype(np.float32)
        shade = smooth(-0.10, 0.22, side + rough * 0.5)[..., None]
        bare = smooth(0.02, 0.05, depth - 0.055 + rough * 0.22) * smooth(0.0, 0.10, rough + 0.02)
        color = rgb(snow) * (1 - shade) + rgb(rock) * shade
        lay(image, color + (rgb(rock) * 0.85 - color) * (bare * 0.55)[..., None], below(edge))
        lay(image, "#8f9ccf", smooth(0.02, 0.26, Y - edge) * 0.7)
    at, rng = np.arange(W) / H, np.random.default_rng(820)

    def slope(seed, base, wave, light, dark):
        edge = base - line(seed, 3, 2) * wave
        depth = Y - edge
        lay(image, ramp(depth, (0, light), (0.22, dark), (1, dark)) * (1 + (clouds(seed + 1, 16, 14, 4) - 0.5) * 0.10)[..., None], below(edge))
        return edge

    def tree(x, y, high):
        for step in range(7):
            up = y - high * (0.10 + step * 0.125)
            half, tall = high * (0.25 - step * 0.031), high * 0.22
            layer = shape(((x - half, up), (x - half * 0.45, up + high * 0.022), (x, up + high * 0.006), (x + half * 0.5, up + high * 0.024), (x + half, up), (x, up - tall)), False)
            lay(image, "#16335a", layer)
            cap = shape(((x - half * 0.98, up - high * 0.002), (x - half * 0.42, up - high * 0.040), (x - half * 0.1, up - high * 0.022), (x + half * 0.22, up - high * 0.055), (x + half * 0.42, up - high * 0.085), (x, up - tall)), False)
            lay(image, "#e3ebff", cap * 0.93)

    def house(x, y, wide, high, wall, church=False):
        warm = np.exp(-np.hypot((X - x) * 0.8, (Y - y - 0.015) * 1.5) / (wide * 0.95))
        glow(image, "#ffb347", warm * 0.42)
        half, roof = wide / 2, high * 0.95
        lay(image, rgb(wall) * (0.95 - 0.35 * smooth(-half, half, X - x))[..., None], shape(((x - half, y), (x - half, y - high), (x + half, y - high), (x + half, y)), False))
        chimney = x + half * 0.45
        if not church:
            lay(image, "#5b3a45", shape(((chimney - 0.007, y - high - roof * 0.3), (chimney - 0.007, y - high - roof * 1.02), (chimney + 0.007, y - high - roof * 1.02), (chimney + 0.007, y - high - roof * 0.3)), False))
            lay(image, "#ffffff", shape(((chimney - 0.009, y - high - roof), (chimney - 0.007, y - high - roof * 1.1), (chimney + 0.007, y - high - roof * 1.1), (chimney + 0.009, y - high - roof)), False))
            rise = np.clip((y - high - roof * 1.1 - Y) / 0.17, 0, 1)
            drift = chimney + rise * 0.05 + 0.010 * np.sin(rise * 9 + x * 20)
            glow(image, "#dfe6ff", np.exp(-((X - drift) / (0.004 + 0.018 * rise)) ** 2) * smooth(0, 0.05, rise) * (1 - rise) ** 1.4 * 0.5)
        lay(image, "#eef3ff", shape(((x - half * 1.22, y - high * 0.93), (x - half * 1.17, y - high * 1.10), (x - half * 0.5, y - high - roof * 0.62), (x, y - high - roof), (x + half * 0.5, y - high - roof * 0.62), (x + half * 1.17, y - high * 1.10), (x + half * 1.22, y - high * 0.93)), False))
        lay(image, rgb(wall) * 0.8, shape(((x - half * 0.86, y - high * 0.98), (x, y - high - roof * 0.70), (x + half * 0.86, y - high * 0.98)), False))
        def window(wx, wy, a, b):
            glow(image, "#ffae42", np.exp(-np.hypot(X - wx, Y - wy) / (a * 2.2)) * 0.45)
            inside = smooth(PIXEL, -PIXEL, np.maximum(np.abs(X - wx) - a, np.abs(Y - wy) - b))
            lay(image, ramp((Y - wy) / b, (-1, "#ffe9a3"), (1, "#ffb64a")), inside)
            lay(image, "#6b3b2a", inside * np.maximum(smooth(0.0011, 0.0004, np.abs(X - wx)), smooth(0.0011, 0.0004, np.abs(Y - wy))))
            lay(image, "#ffffff", smooth(PIXEL, -PIXEL, np.maximum(np.abs(X - wx) - a * 1.2, np.abs(Y - wy - b * 1.1) - b * 0.13)))
        a, b = wide * 0.085, high * 0.17
        for place in ((-0.28, 0.28) if wide < 0.13 else (-0.33, 0.0, 0.33)):
            window(x + wide * place, y - high * 0.62, a, b)
        window(x, y - high - roof * 0.26, a * 0.8, b * 0.8)
        door = x - wide * 0.12
        lay(image, "#4a2430", shape(((door - a, y), (door - a, y - high * 0.36), (door + a, y - high * 0.36), (door + a, y)), False))
        lay(image, "#f4f7ff", smooth(0, 0.004, Y - (y - 0.006 - 0.004 * np.sin((X - x) * 90))) * smooth(half * 1.25, half * 1.0, np.abs(X - x)) * smooth(0.016, 0.004, Y - y))

    far = slope(830, 0.72, 0.05, "#c6d1f0", "#93a3d6")
    for x in np.sort(rng.random(46)) * WIDE:
        tree(x, far[min(W - 1, int(x * H))] + 0.012, 0.05 + 0.04 * rng.random())
    near = slope(834, 0.82, 0.07, "#dbe4fb", "#9fb0e0")
    on = lambda edge, x: float(edge[min(W - 1, int(x * H))])
    x, y = 0.83, on(near, 0.83) + 0.012
    tower = 0.036
    lay(image, ramp((X - x) / tower, (-1, "#d9c2b4"), (1, "#8d7590")), shape(((x - tower, y), (x - tower, y - 0.20), (x + tower, y - 0.20), (x + tower, y)), False))
    lay(image, "#e9f0ff", shape(((x - tower * 1.25, y - 0.195), (x - tower * 0.5, y - 0.26), (x, y - 0.40), (x + tower * 0.5, y - 0.26), (x + tower * 1.25, y - 0.195)), False))
    lay(image, "#93a3d6", shape(((x, y - 0.40), (x + tower * 0.5, y - 0.26), (x + tower * 1.25, y - 0.195), (x + tower * 0.3, y - 0.195)), False) * 0.8)
    glow(image, "#ffb347", np.exp(-np.hypot(X - x, Y - y + 0.155) * 45) * 0.6)
    lay(image, "#ffe39a", disc(x, y - 0.155, 0.012))
    house(0.915, on(near, 0.915) + 0.014, 0.14, 0.065, "#c9a99b", True)
    for x, wide, wall in ((0.60, 0.105, "#9c4a45"), (1.09, 0.12, "#8a5a44"), (0.42, 0.10, "#b98a5a"), (1.27, 0.10, "#a3504a")):
        house(x, on(near, x) + 0.012, wide, wide * 0.52, wall)
    for x in (0.50, 0.70, 1.00, 1.19, 1.37, 0.31):
        tree(x, on(near, x) + 0.02, 0.10 + 0.04 * rng.random())
    front = slope(838, 0.95, 0.08, "#eaf0ff", "#a9b9e6")
    for x, wide, wall in ((0.76, 0.17, "#8f3f42"), (1.17, 0.16, "#a8734a")):
        house(x, on(front, x) + 0.014, wide, wide * 0.52, wall)
    for x, high in ((0.10, 0.44), (0.235, 0.30), (1.50, 0.42), (1.385, 0.26), (0.56, 0.17), (0.98, 0.15)):
        tree(x, on(front, x) + 0.05, high)
    slope(842, 1.05, 0.10, "#f3f7ff", "#b9c7ee")
    for _ in range(620):
        fx, fy, r = rng.random() * WIDE, rng.random(), 0.0010 + 0.0034 * rng.random() ** 3
        a, b, reach = int(fx * H), int(fy * H), int(r * H * 2) + 2
        ys, xs = slice(max(0, b - reach), b + reach), slice(max(0, a - reach), a + reach)
        spot = smooth(r * 1.3, r * 0.3, np.hypot(X[ys, xs] - fx, Y[ys, xs] - fy))[..., None] * (0.45 + 0.5 * rng.random())
        image[ys, xs] += (1 - image[ys, xs]) * spot
    return image


PICTURES = {f.__name__: f for f in (aurora, dunes, shore, ridges, city, forest, balloons, whale, village)}

if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(SMALL, exist_ok=True)
    for name in sys.argv[1:] or PICTURES:
        picture = np.clip(PICTURES[name](), 0, 1) * 255 + np.random.default_rng(1).random((H, W, 1), np.float32) - 0.5
        picture = Image.fromarray(np.clip(picture, 0, 255).round().astype(np.uint8))
        picture.save(f"{OUT}/{name}.jpg", quality=90, subsampling=0, optimize=True)
        picture.resize((960, 600), Image.LANCZOS).save(f"{SMALL}/{name}.jpg", quality=82, optimize=True)
        print(name, os.path.getsize(f"{OUT}/{name}.jpg") // 1024, "KB", flush=True)
