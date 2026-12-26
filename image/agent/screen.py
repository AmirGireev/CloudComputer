# Runs one virtual screen with its own desktop and connects people to it.
import asyncio
import base64
import io
import os
import signal
import struct
import time

from PIL import Image
from Xlib import X, Xatom, display, error
from Xlib.ext import shape as outline, xfixes
from Xlib.protocol import event as xevent

import wire
from arbiter import Arbiter
from media import KINDS, AudioStream, VideoStream
from rfb import RfbInput

UID, HOME = 1000, "/home/pc"
RUN = "/run/cloudpc"
PULSE = f"unix:{RUN}/sound"
DOCK_GAP, DOCK_RADIUS, MENU_RADIUS = 7, 16, 14
SECOND = 100


def ignore_errors(*_):
    pass


def even(value, low, high):
    return max(low, min(high, int(value))) // 2 * 2


def round_rows(width, height, radius, top=0):
    rows = []
    for y in range(radius):
        cut = round(radius - (radius * radius - (radius - y - 0.5) ** 2) ** 0.5)
        rows += [(cut, top + y, width - 2 * cut, 1), (cut, top + height - 1 - y, width - 2 * cut, 1)]
    return [*rows, (0, top + radius, width, height - 2 * radius)]


class Screen:
    def __init__(self, number, person, name, width, height, phone, emit):
        self.number, self.person, self.name, self.phone, self.emit = number, person, name, phone, emit
        self.width, self.height = even(width, 320, 3840), even(height, 320, 2160)
        self.second, self.shaping, self.goal = None, asyncio.Lock(), {}
        self.display = f":{number}"
        self.processes, self.streams, self.audio = [], {}, None
        self.rfb, self.arbiter = RfbInput(), Arbiter(self)
        self.inputs, self.tasks = asyncio.Queue(), []
        self.shape, self.windows, self.clip, self.rounded, self.hands = None, set(), None, {}, {}
        self.loop = asyncio.get_running_loop()

    def env(self):
        return {
            "HOME": HOME, "USER": "pc", "LOGNAME": "pc", "SHELL": "/bin/bash", "LANG": "C.UTF-8",
            "PATH": "/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin:/usr/games",
            "DISPLAY": self.display, "XDG_RUNTIME_DIR": f"{RUN}/{self.number}", "XDG_CURRENT_DESKTOP": "XFCE",
            "XDG_CONFIG_DIRS": "/etc/xdg", "XDG_DATA_DIRS": "/usr/local/share:/usr/share",
            "PULSE_SERVER": PULSE, "PULSE_SINK": f"screen{self.number}", "CLOUDPC_PERSON": self.person, "NO_AT_BRIDGE": "1",
            "TZ": os.environ.get("TZ", "UTC"),
        }

    async def spawn(self, *command, log="desktop"):
        with open(f"/tmp/{log}-{self.number}.log", "ab") as out:
            process = await asyncio.create_subprocess_exec(
                *command, env=self.env(), cwd=HOME, user=UID, group=UID, extra_groups=[], stdin=asyncio.subprocess.DEVNULL,
                stdout=out, stderr=out, start_new_session=True,
            )
        self.processes.append(process)
        return process

    async def start(self):
        folder, sock = f"{RUN}/{self.number}", f"{RUN}/{self.number}/vnc"
        os.makedirs(folder, mode=0o700, exist_ok=True)
        os.chown(folder, UID, UID)
        server = await self.spawn(
            "Xtigervnc", self.display, "-geometry", f"{self.width}x{self.height}", "-depth", "24", "-SecurityTypes", "None",
            "-rfbport", "-1", "-rfbunixpath", sock, "-AlwaysShared", "-SendCutText=0", "-AcceptCutText=0", "-SetPrimary=0", "-s", "0", "-dpms", log="screen",
        )
        for _ in range(200):
            if server.returncode is not None:
                raise RuntimeError("the screen could not start")
            try:
                self.x = display.Display(self.display)
                self.watch = display.Display(self.display)
                await self.rfb.connect(sock)
                break
            except (error.DisplayError, OSError):
                await asyncio.sleep(0.05)
        else:
            raise RuntimeError("the screen did not start in time")
        for connection in (self.x, self.watch):
            connection.set_error_handler(ignore_errors)
            connection.xfixes_query_version()
        self.root = self.watch.screen().root
        self.root.change_attributes(event_mask=X.PropertyChangeMask | X.StructureNotifyMask)
        self.watch.xfixes_select_cursor_input(self.root, xfixes.XFixesDisplayCursorNotifyMask)
        self.clipboard = self.watch.intern_atom("CLIPBOARD")
        self.watch.xfixes_select_selection_input(self.root, self.clipboard, xfixes.XFixesSetSelectionOwnerNotifyMask)
        self.watch.flush()
        self.loop.add_reader(self.watch.fileno(), self._events)
        self.tasks.append(asyncio.create_task(self._work()))
        await self.sound()
        await self.spawn("dbus-run-session", "--", "/opt/cloudpc/session.sh")
        self._read_shape()

    async def sound(self):
        process = await asyncio.create_subprocess_exec(
            "pactl", "load-module", "module-null-sink", f"sink_name=screen{self.number}", env=self.env(), user=UID, group=UID,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )
        self.has_sound = await process.wait() == 0

    def monitors(self):
        return [(self.width, self.height), *([self.second] if self.second else [])]

    async def stop(self):
        self.quiet()
        self.loop.remove_reader(self.watch.fileno())
        for task in self.tasks:
            task.cancel()
        self.rfb.close()
        for sig in (signal.SIGTERM, signal.SIGKILL):
            for process in reversed(self.processes):
                try:
                    os.killpg(process.pid, sig)
                except ProcessLookupError:
                    pass
            await asyncio.sleep(0.4)

    def push(self, message):
        if message["op"] == "resize":
            self.goal[bool(message.get("second"))] = even(message["width"], 320, 3840), even(message["height"], 320, 2160)
        self.inputs.put_nowait(message)

    async def _work(self):
        while True:
            m = await self.inputs.get()
            try:
                if m["op"] == "pointer":
                    wide, high = sum(w for w, _ in self.monitors()), max(h for _, h in self.monitors())
                    x, y = (max(0, min(limit - 1, int(m[axis]))) for axis, limit in (("x", wide), ("y", high)))
                    await self.arbiter.pointer(m["who"], x, y, int(m["buttons"]) & 127)
                elif m["op"] == "key":
                    await self.arbiter.key(m["who"], int(m["sym"]) & 0xFFFFFFFF, bool(m["down"]))
                elif m["op"] == "leave":
                    await self.arbiter.leave(m["who"])
                elif m["op"] == "resize":
                    size = self.goal[bool(m.get("second"))]
                    if not m.get("second"):
                        await self._resize(size, self.second)
                    elif self.second:
                        await self._resize((self.width, self.height), size)
            except Exception as problem:
                print("input failed:", repr(problem), flush=True)

    async def pointer(self, x, y, buttons):
        self.rfb.pointer(x, y, buttons)

    async def key(self, sym, down):
        self.rfb.key(sym, down)

    async def settle(self):
        await self.rfb.settle()

    async def focused(self):
        window = self.x.get_input_focus().focus
        return window.id if hasattr(window, "id") else None

    async def set_focus(self, window):
        self.x.create_resource_object("window", window).set_input_focus(X.RevertToParent, X.CurrentTime)
        self.x.sync()

    async def set_second(self, size):
        await self._resize((self.width, self.height), size and (even(size[0], 320, 3840), even(size[1], 320, 2160)))

    async def _resize(self, first, second):
        async with self.shaping:
            if [first, *([second] if second else [])] == self.monitors():
                return
            active = list(self.streams)
            for stream in self.streams.values():
                stream.pause()
            for key in active:
                self.streams.pop(key).stop()
            wanted = self.rfb.resize([first, *([second] if second else [])])
            for _ in range(100):
                shape = self.x.screen().root.get_geometry()
                if (shape.width, shape.height) == wanted:
                    break
                await asyncio.sleep(0.02)
            else:
                first, second, wanted = (self.width, self.height), self.second, None
            closed = self.second and not second
            (self.width, self.height), self.second = first, second
            for part in (False, True):
                self._watch([name for p, name in active if p == part], part)
            self.announce()
            if not wanted:
                raise RuntimeError("the screen could not change its size")
            if closed:
                self.loop.call_later(0.5, self._bring_back)

    def _bring_back(self):
        atom = self.watch.intern_atom
        found = self.root.get_full_property(atom("_NET_CLIENT_LIST"), Xatom.WINDOW)
        for number in found.value if found else ():
            window = self.watch.create_resource_object("window", number)
            kind = window.get_full_property(atom("_NET_WM_WINDOW_TYPE"), Xatom.ATOM)
            if kind and {atom("_NET_WM_WINDOW_TYPE_DOCK"), atom("_NET_WM_WINDOW_TYPE_DESKTOP")} & set(kind.value):
                continue
            size, corner = window.get_geometry(), self.root.translate_coords(window, 0, 0)
            edges = window.get_full_property(atom("_NET_FRAME_EXTENTS"), Xatom.CARDINAL)
            left, right, top, _ = edges.value if edges else (0, 0, 0, 0)
            x = corner.x - left
            if x + left + size.width + right <= self.width:
                continue
            place = [1 | 1 << 8 | 1 << 9 | 2 << 12, max(0, self.width - size.width - left - right), max(0, corner.y - top), 0, 0]
            message = xevent.ClientMessage(window=window, client_type=atom("_NET_MOVERESIZE_WINDOW"), data=(32, place))
            self.root.send_event(message, event_mask=X.SubstructureRedirectMask | X.SubstructureNotifyMask)
        self.watch.flush()

    def announce(self):
        self.emit(wire.pack_json({"op": "size", "screen": self.number, **self.sizes()}))

    def sizes(self):
        return {"width": self.width, "height": self.height, "second": self.second and {"width": self.second[0], "height": self.second[1]}}

    def quiet(self):
        self.stream([])
        self.stream([], second=True)

    def _watch(self, codecs, second):
        if second and not self.second:
            codecs = []
        extra = [k for k in self.streams if k[0] == second and k[1] not in codecs]
        region = (self.width, 0, *(self.second or (0, 0))) if second else (0, 0, self.width, self.height)
        missing = [name for name in codecs if name in KINDS and (second, name) not in self.streams]
        if not extra and not missing:
            return
        # A running stream locks the display for each picture, so a new one could wait for it forever.
        for stream in self.streams.values():
            stream.pause()
        for key in extra:
            self.streams.pop(key).stop()
        for name in missing:
            kind = KINDS[name]
            self.streams[second, name] = VideoStream(self.display, name, lambda data, key, kind=kind: self._packet(kind, data, key, second), region)
        for stream in reversed(self.streams.values()):
            stream.start()

    def stream(self, codecs, sound=False, second=False):
        self._watch(codecs, second)
        if second:
            return
        if sound and self.has_sound and not self.audio:
            self.audio = AudioStream(PULSE, f"screen{self.number}.monitor", lambda data, key: self._packet(wire.AUDIO, data, key))
            self.audio.start()
        elif not sound and self.audio:
            self.audio.stop()
            self.audio = None

    def _packet(self, kind, data, key, second=False):
        self.loop.call_soon_threadsafe(self.emit, wire.pack(kind, self.number + SECOND * second, bytes([key]) + data))

    def keyframe(self, second=False):
        for (part, _), stream in self.streams.items():
            if part == second:
                stream.keyframe()

    def _events(self):
        shape = clip = windows = False
        moved = set()
        while self.watch.pending_events():
            e = self.watch.next_event()
            kind = type(e).__name__
            if kind == "DisplayCursorNotify":
                shape = True
            elif kind == "SetSelectionOwnerNotify":
                clip = True
            elif e.type == X.ConfigureNotify and e.window.id in self.rounded:
                moved.add(e.window.id)
            elif e.type == X.PropertyNotify and self.watch.get_atom_name(e.atom) == "_NET_CLIENT_LIST":
                windows = True
        if shape:
            self._read_shape()
        if clip:
            asyncio.create_task(self._read_clip())
        if windows:
            self._find_round()
        for window in moved:
            self._round(window)
        if windows and self.phone:
            self._fill_phone()

    def _find_round(self):
        found = self.root.get_full_property(self.watch.intern_atom("_NET_CLIENT_LIST"), Xatom.WINDOW)
        current = set(found.value) if found else set()
        self.rounded = {number: size for number, size in self.rounded.items() if number in current}
        for number in current - self.rounded.keys():
            window = self.watch.create_resource_object("window", number)
            name = window.get_wm_class() or ("", "")
            if name[1] in ("Xfce4-panel", "Wrapper-2.0"):
                window.change_attributes(event_mask=X.StructureNotifyMask)
                self.rounded[number] = None
                self._round(number)

    def _round(self, number):
        window = self.watch.create_resource_object("window", number)
        size = window.get_geometry()
        if self.rounded.get(number) == (size.width, size.height, self.width):
            return
        self.rounded[number] = (size.width, size.height, self.width)
        kind = window.get_full_property(self.watch.intern_atom("_NET_WM_WINDOW_TYPE"), Xatom.ATOM)
        dock = bool(kind) and self.watch.intern_atom("_NET_WM_WINDOW_TYPE_DOCK") in kind.value
        gap, radius = (DOCK_GAP, DOCK_RADIUS) if dock else (0, MENU_RADIUS)
        plain = dock and size.width >= self.width or min(size.width, size.height - 2 * gap) < 2 * radius
        rows = [(0, 0, size.width, size.height)] if plain else round_rows(size.width, size.height - 2 * gap, radius, gap)
        window.shape_rectangles(outline.SO.Set, outline.SK.Bounding, 0, 0, 0, rows)
        self.watch.flush()

    def _read_shape(self):
        image = self.watch.xfixes_get_cursor_image(self.root)
        pixels = struct.pack(f"<{len(image.cursor_image)}I", *image.cursor_image)
        out = io.BytesIO()
        if image.width and image.height:
            Image.frombuffer("RGBa", (image.width, image.height), pixels, "raw", "BGRa", 0, 1).convert("RGBA").save(out, "PNG")
        self.shape = {"op": "shape", "screen": self.number, "x": image.xhot, "y": image.yhot, "png": base64.b64encode(out.getvalue()).decode()}
        self.emit(wire.pack_json(self.shape))
        self.loop.call_soon(self._events)

    def use_phone(self, phone):
        if phone and not self.phone:
            self.windows = set()
            self._fill_phone()
        self.phone = phone

    def _fill_phone(self):
        atom = self.watch.intern_atom
        found = self.root.get_full_property(atom("_NET_CLIENT_LIST"), Xatom.WINDOW)
        current = set(found.value) if found else set()
        for number in current - self.windows:
            window = self.watch.create_resource_object("window", number)
            kind = window.get_full_property(atom("_NET_WM_WINDOW_TYPE"), Xatom.ATOM)
            if window.get_wm_transient_for() or (kind and atom("_NET_WM_WINDOW_TYPE_NORMAL") not in kind.value):
                continue
            states = (32, [1, atom("_NET_WM_STATE_MAXIMIZED_VERT"), atom("_NET_WM_STATE_MAXIMIZED_HORZ"), 1, 0])
            message = xevent.ClientMessage(window=window, client_type=atom("_NET_WM_STATE"), data=states)
            self.root.send_event(message, event_mask=X.SubstructureRedirectMask | X.SubstructureNotifyMask)
        self.windows = current
        self.watch.flush()

    async def _xclip(self, *arguments, text=None):
        process = await asyncio.create_subprocess_exec(
            "xclip", "-selection", "clipboard", *arguments, env=self.env(), user=UID, group=UID,
            stdin=asyncio.subprocess.PIPE if text is not None else asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE if text is None else asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            out, _ = await asyncio.wait_for(process.communicate(text.encode() if text is not None else None), 2)
            return out.decode(errors="replace") if out and process.returncode == 0 else ""
        except asyncio.TimeoutError:
            process.kill()
            return ""

    async def _read_clip(self):
        text = await self._xclip("-o", "-t", "UTF8_STRING")
        pasted, self.clip = text == self.clip, None
        if text and len(text) < 500_000 and not pasted:
            self.emit(wire.pack_json({"op": "clip", "screen": self.number, "text": text}))

    async def paste(self, text):
        self.clip = text
        await self._xclip("-i", text=text)

    def capture(self):
        connection = display.Display(self.display)
        try:
            root = connection.screen().root
            size = root.get_geometry()
            width, height = min(size.width, self.width), min(size.height, self.height)
            raw = root.get_image(0, 0, width, height, X.ZPixmap, 0xFFFFFFFF).data
            return Image.frombuffer("RGB", (width, height), raw, "raw", "BGRX", 0, 1)
        finally:
            connection.close()

    def thumbnail(self, width=320):
        picture = self.capture()
        picture.thumbnail((width, width))
        out = io.BytesIO()
        picture.save(out, "JPEG", quality=70)
        return base64.b64encode(out.getvalue()).decode()

    def describe(self):
        return {"screen": self.number, "person": self.person, **self.sizes(), "phone": self.phone, "since": time.time()}
