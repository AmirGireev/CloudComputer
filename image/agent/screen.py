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
from Xlib.ext import xfixes
from Xlib.protocol import event as xevent

import wire
from arbiter import Arbiter
from media import KINDS, AudioStream, VideoStream
from rfb import RfbInput

UID, HOME = 1000, "/home/pc"
RUN = "/run/cloudpc"
PULSE = f"unix:{RUN}/sound"


def ignore_errors(*_):
    pass


def even(value, low, high):
    return max(low, min(high, int(value))) // 2 * 2


class Screen:
    def __init__(self, number, person, name, width, height, phone, emit):
        self.number, self.person, self.name, self.phone, self.emit = number, person, name, phone, emit
        self.width, self.height = even(width, 320, 3840), even(height, 320, 2160)
        self.display = f":{number}"
        self.processes, self.streams, self.audio = [], {}, None
        self.rfb, self.arbiter = RfbInput(), Arbiter(self)
        self.inputs, self.tasks = asyncio.Queue(), []
        self.shape, self.windows, self.clip = None, set(), None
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

    async def stop(self):
        self.stream([])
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
        self.inputs.put_nowait(message)

    async def _work(self):
        while True:
            m = await self.inputs.get()
            try:
                if m["op"] == "pointer":
                    x, y = (max(0, min(limit - 1, int(m[axis]))) for axis, limit in (("x", self.width), ("y", self.height)))
                    await self.arbiter.pointer(m["who"], x, y, int(m["buttons"]) & 127)
                elif m["op"] == "key":
                    await self.arbiter.key(m["who"], int(m["sym"]) & 0xFFFFFFFF, bool(m["down"]))
                elif m["op"] == "leave":
                    await self.arbiter.leave(m["who"])
                elif m["op"] == "resize":
                    await self._resize(m["width"], m["height"])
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

    async def _resize(self, width, height):
        width, height = even(width, 320, 3840), even(height, 320, 2160)
        if (width, height) == (self.width, self.height):
            return
        self.rfb.resize(width, height)
        for _ in range(100):
            shape = self.x.screen().root.get_geometry()
            if (shape.width, shape.height) != (self.width, self.height):
                self.width, self.height = shape.width, shape.height
                break
            await asyncio.sleep(0.02)
        active = [name for name in self.streams]
        sound = self.audio is not None
        self.stream([])
        self.stream(active, sound)
        self.announce()

    def announce(self):
        self.emit(wire.pack_json({"op": "size", "screen": self.number, "width": self.width, "height": self.height}))

    def stream(self, codecs, sound=False):
        for name in [n for n in self.streams if n not in codecs]:
            self.streams.pop(name).stop()
        for name in codecs:
            if name in KINDS and name not in self.streams:
                kind = KINDS[name]
                self.streams[name] = VideoStream(self.display, name, lambda data, key, kind=kind: self._packet(kind, data, key))
                self.streams[name].start()
        if sound and self.has_sound and not self.audio:
            self.audio = AudioStream(PULSE, f"screen{self.number}.monitor", lambda data, key: self._packet(wire.AUDIO, data, key))
            self.audio.start()
        elif not sound and self.audio:
            self.audio.stop()
            self.audio = None

    def _packet(self, kind, data, key):
        self.loop.call_soon_threadsafe(self.emit, wire.pack(kind, self.number, bytes([key]) + data))

    def keyframe(self):
        for stream in self.streams.values():
            stream.keyframe()

    def _events(self):
        shape = clip = windows = False
        while self.watch.pending_events():
            e = self.watch.next_event()
            kind = type(e).__name__
            if kind == "DisplayCursorNotify":
                shape = True
            elif kind == "SetSelectionOwnerNotify":
                clip = True
            elif e.type == X.PropertyNotify and self.watch.get_atom_name(e.atom) == "_NET_CLIENT_LIST":
                windows = True
        if shape:
            self._read_shape()
        if clip:
            asyncio.create_task(self._read_clip())
        if windows and self.phone:
            self._fill_phone()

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

    def thumbnail(self, width=320):
        connection = display.Display(self.display)
        try:
            root = connection.screen().root
            size = root.get_geometry()
            raw = root.get_image(0, 0, size.width, size.height, X.ZPixmap, 0xFFFFFFFF).data
            picture = Image.frombuffer("RGB", (size.width, size.height), raw, "raw", "BGRX", 0, 1)
            picture.thumbnail((width, width))
            out = io.BytesIO()
            picture.save(out, "JPEG", quality=70)
            return base64.b64encode(out.getvalue()).decode()
        finally:
            connection.close()

    def describe(self):
        return {"screen": self.number, "person": self.person, "width": self.width, "height": self.height, "phone": self.phone, "since": time.time()}
