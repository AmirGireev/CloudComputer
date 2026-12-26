# Carries out what Claude wants to do on a screen: look, click, type and run commands.
import asyncio
import base64
import io
import signal
import os

from PIL import Image
from Xlib import XK

BUTTONS = {"left_click": 1, "middle_click": 2, "right_click": 4, "double_click": 1, "triple_click": 1}
REPEATS = {"double_click": 2, "triple_click": 3}
WHEEL = {"up": 8, "down": 16, "left": 32, "right": 64}
NAMES = {
    "ctrl": "Control_L", "control": "Control_L", "alt": "Alt_L", "shift": "Shift_L", "super": "Super_L", "win": "Super_L", "cmd": "Super_L", "meta": "Super_L",
    "enter": "Return", "return": "Return", "esc": "Escape", "escape": "Escape", "del": "Delete", "delete": "Delete", "backspace": "BackSpace", "tab": "Tab",
    "space": "space", "up": "Up", "down": "Down", "left": "Left", "right": "Right", "home": "Home", "end": "End", "pageup": "Page_Up", "pagedown": "Page_Down",
    "page_up": "Page_Up", "page_down": "Page_Down", "insert": "Insert",
}
LONGEST_WAIT, OUTPUT = 30, 12_000


def sym_of(char):
    code = ord(char)
    return {"\n": 0xFF0D, "\r": 0xFF0D, "\t": 0xFF09}.get(char) or (code if code < 0x100 else 0x01000000 | code)


def key_syms(text):
    if text == "+":
        return [sym_of("+")]
    syms = []
    for part in text.replace("++", "+plus").split("+"):
        part = part.strip()
        sym = XK.string_to_keysym(NAMES.get(part.lower(), part)) or (sym_of(part) if len(part) == 1 else 0)
        if not sym:
            raise ValueError(f"there is no key called {part!r}")
        syms.append(sym)
    return syms


class Hands:
    def __init__(self, screen, who, sleep=asyncio.sleep):
        self.screen, self.who, self.sleep = screen, who, sleep
        self.part, self.scale, self.wide, self.high = 0, 1, screen.width, screen.height
        self.x, self.y = screen.width // 2, screen.height // 2

    def look_at(self, part, wide, high):
        """Works on one part of a screen and sees it scaled into a picture of this size."""
        width, height = self.screen.parts[part]
        if part != self.part:
            self.x, self.y = width // 2, height // 2
        self.part, self.wide, self.high, self.scale = part, wide, high, min(wide / width, high / height)

    def edges(self):
        return self.screen.parts[self.part] if hasattr(self.screen, "parts") else (self.screen.width, self.screen.height)

    async def act(self, name, given):
        if name == "screenshot":
            return {"image": await asyncio.to_thread(self.picture)}
        if name == "zoom":
            return {"image": await asyncio.to_thread(self.picture, self.region(given["region"]))}
        if name == "cursor_position":
            return {"text": f"{round(self.x * self.scale)}, {round(self.y * self.scale)}"}
        if name in BUTTONS:
            await self.click(BUTTONS[name], REPEATS.get(name, 1), given)
        elif name == "mouse_move":
            await self.move(given["coordinate"])
        elif name in ("left_mouse_down", "left_mouse_up"):
            await self.mouse(1 if name.endswith("down") else 0)
        elif name == "left_click_drag":
            await self.drag(given)
        elif name == "scroll":
            await self.scroll(given)
        elif name == "type":
            await self.type(str(given["text"]))
        elif name == "key":
            for _ in range(max(1, min(100, int(given.get("repeat", 1))))):
                await self.press(key_syms(given["text"]))
        elif name == "hold_key":
            await self.press(key_syms(given["text"]), self.seconds(given))
        elif name == "wait":
            await self.sleep(self.seconds(given))
        else:
            raise ValueError(f"{name} is not possible here")
        return {"text": "OK"}

    def seconds(self, given):
        return max(0, min(LONGEST_WAIT, float(given["duration"])))

    def place(self, point):
        width, height = self.edges()
        x, y = int(point[0] / self.scale), int(point[1] / self.scale)
        if not (0 <= x < width and 0 <= y < height):
            raise ValueError(f"{int(point[0])}, {int(point[1])} is outside the screen, which is {int(width * self.scale)} by {int(height * self.scale)}")
        return x, y

    def region(self, box):
        width, height = self.edges()
        left, top, right, bottom = (int(value / self.scale) for value in box)
        left, right = max(0, left), min(width, right)
        top, bottom = max(0, top), min(height, bottom)
        if right <= left or bottom <= top:
            raise ValueError("this region is empty")
        return left, top, right, bottom

    async def mouse(self, buttons):
        for _ in range(40):
            if await self.screen.arbiter.pointer(self.who, self.left() + self.x, self.y, buttons):
                return
            await self.sleep(0.1)
        raise RuntimeError("a person is using the mouse on this screen right now")

    def left(self):
        return self.screen.left(self.part) if self.part else 0

    async def move(self, point, buttons=0):
        self.x, self.y = self.place(point)
        await self.mouse(buttons)

    async def hold(self, given, down):
        syms = key_syms(given["text"]) if given.get("text") else []
        for sym in syms if down else reversed(syms):
            await self.screen.arbiter.key(self.who, sym, down)

    async def click(self, button, times, given):
        if given.get("coordinate"):
            await self.move(given["coordinate"])
        await self.hold(given, True)
        try:
            for _ in range(times):
                await self.mouse(button)
                await self.sleep(0.03)
                await self.mouse(0)
                await self.sleep(0.05)
        finally:
            await self.hold(given, False)

    async def drag(self, given):
        end = self.place(given["coordinate"])
        await self.move(given["start_coordinate"])
        start = self.x, self.y
        await self.hold(given, True)
        try:
            await self.mouse(1)
            for step in range(1, 13):
                self.x, self.y = (int(a + (b - a) * step / 12) for a, b in zip(start, end))
                await self.mouse(1)
                await self.sleep(0.02)
            await self.mouse(0)
        finally:
            await self.hold(given, False)

    async def scroll(self, given):
        if given.get("coordinate"):
            await self.move(given["coordinate"])
        await self.hold(given, True)
        try:
            for _ in range(max(1, min(50, int(given.get("scroll_amount", 3))))):
                await self.mouse(WHEEL[given["scroll_direction"]])
                await self.mouse(0)
                await self.sleep(0.02)
        finally:
            await self.hold(given, False)

    async def press(self, syms, seconds=0.0):
        for sym in syms:
            await self.screen.arbiter.key(self.who, sym, True)
        if seconds:
            await self.sleep(seconds)
        for sym in reversed(syms):
            await self.screen.arbiter.key(self.who, sym, False)

    async def type(self, text):
        for char in text:
            await self.press([sym_of(char)])
            await self.sleep(0.004)
        await self.screen.settle()

    def picture(self, box=None):
        image = self.screen.capture(self.part) if self.part else self.screen.capture()
        if box:
            image = image.crop(box)
        scale = min(self.wide / image.width, self.high / image.height)
        if scale != 1:
            image = image.resize((max(1, int(image.width * scale)), max(1, int(image.height * scale))), Image.LANCZOS)
        if not box and image.size != (self.wide, self.high):
            whole = Image.new("RGB", (self.wide, self.high))
            whole.paste(image)
            image = whole
        out = io.BytesIO()
        image.save(out, "JPEG", quality=85)
        return base64.b64encode(out.getvalue()).decode()

    async def run(self, command, seconds=60):
        process = await asyncio.create_subprocess_exec(
            "bash", "-c", command, env=self.screen.env(), cwd=self.screen.env()["HOME"], user=1000, group=1000, extra_groups=[],
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, start_new_session=True,
        )
        parts = []

        async def read():
            while part := await process.stdout.read(65536):
                parts.append(part)
                if sum(map(len, parts)) > OUTPUT * 8:
                    del parts[1:-1]

        try:
            await asyncio.wait_for(read(), seconds)
            code = await process.wait()
        except asyncio.TimeoutError:
            os.killpg(process.pid, signal.SIGKILL)
            code = f"stopped after {seconds} seconds"
        text = b"".join(parts).decode(errors="replace")
        if len(text) > OUTPUT:
            text = f"{text[:OUTPUT // 2]}\n[shortened]\n{text[-OUTPUT // 2:]}"
        return {"text": f"{text}\nexit: {code}".strip()}
