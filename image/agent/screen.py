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

import card
import carry
import docks
import files
import looks
import walls
import wire
from arbiter import Arbiter
from media import KINDS, AudioStream, VideoStream, park
from rfb import RfbInput

UID, HOME = 1000, "/home/pc"
RUN = "/run/cloudpc"
PULSE = f"unix:{RUN}/sound"
DOCK_GAP, DOCK_RADIUS, MENU_RADIUS = 7, 16, 14
MOST_PARTS = 4
PART = 16


def ignore_errors(*_):
    pass


def even(value, low, high):
    return max(low, min(high, int(value))) // 2 * 2


def fitting(width, height):
    return even(width, 320, 3840), even(height, 320, 2160)


def round_rows(width, height, radius, top=0):
    rows = []
    for y in range(radius):
        cut = round(radius - (radius * radius - (radius - y - 0.5) ** 2) ** 0.5)
        rows += [(cut, top + y, width - 2 * cut, 1), (cut, top + height - 1 - y, width - 2 * cut, 1)]
    return [*rows, (0, top + radius, width, height - 2 * radius)]


class Screen:
    def __init__(self, number, person, name, width, height, phone, emit):
        self.number, self.person, self.name, self.phone, self.emit = number, person, name, phone, emit
        self.parts, self.shaping, self.goal = {0: fitting(width, height)}, asyncio.Lock(), {}
        self.docking, self.docked = asyncio.Lock(), 1
        self.display = f":{number}"
        self.processes, self.streams, self.audio = [], {}, None
        self.rfb, self.arbiter = RfbInput(), Arbiter(self)
        self.inputs, self.tasks = asyncio.Queue(), []
        self.carrying = False
        self.shape, self.windows, self.clip, self.rounded, self.hands = None, set(), None, {}, {}
        self.loop = asyncio.get_running_loop()

    def env(self):
        return {
            "HOME": HOME, "USER": "pc", "LOGNAME": "pc", "SHELL": "/bin/bash", "LANG": "C.UTF-8",
            "PATH": "/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin:/usr/games",
            "DISPLAY": self.display, "XDG_RUNTIME_DIR": f"{RUN}/{self.number}", "XDG_CURRENT_DESKTOP": "XFCE",
            "XDG_CONFIG_DIRS": "/etc/xdg", "XDG_DATA_DIRS": "/usr/local/share:/usr/share",
            "PULSE_SERVER": PULSE, "PULSE_SINK": f"screen{self.number}", "CLOUDPC_PERSON": self.person, "NO_AT_BRIDGE": "1",
            "TZ": os.environ.get("TZ", "UTC"), **card.state["programs"],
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
        docks.forget()
        wall = self._first_wall()
        folder, sock = f"{RUN}/{self.number}", f"{RUN}/{self.number}/vnc"
        width, height = self.parts[0]
        os.makedirs(folder, mode=0o700, exist_ok=True)
        os.chown(folder, UID, UID)
        server = await self.spawn(
            "Xtigervnc", self.display, "-geometry", f"{width}x{height}", "-depth", "24", "-SecurityTypes", "None",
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
        self.hand = await asyncio.to_thread(looks.hand, self.display)
        self.clipboard = self.watch.intern_atom("CLIPBOARD")
        self.watch.xfixes_select_selection_input(self.root, self.clipboard, xfixes.XFixesSetSelectionOwnerNotifyMask)
        self.drag = self.watch.intern_atom("XdndSelection")
        self.watch.xfixes_select_selection_input(self.root, self.drag, xfixes.XFixesSetSelectionOwnerNotifyMask)
        self.watch.flush()
        self.loop.add_reader(self.watch.fileno(), self._events)
        self.tasks.append(asyncio.create_task(self._work()))
        await self.sound()
        await self.spawn("dbus-run-session", "--", "sh", "-c", 'echo "$DBUS_SESSION_BUS_ADDRESS" > "$XDG_RUNTIME_DIR/bus"; python3 /opt/cloudpc/agent/looks.py trust & ' + wall + 'exec /opt/cloudpc/session.sh')
        self._read_shape()

    def _first_wall(self):
        try:
            return walls.begin(self.number)
        except Exception as problem:
            print("the background stays as it was:", repr(problem), flush=True)
            return ""

    async def trust(self):
        with open(f"{RUN}/{self.number}/bus") as source:
            bus = source.read().strip()
        process = await asyncio.create_subprocess_exec(
            "python3", looks.__file__, "trust", env={**self.env(), "DBUS_SESSION_BUS_ADDRESS": bus}, user=UID, group=UID, stderr=asyncio.subprocess.DEVNULL,
        )
        await process.wait()

    async def sound(self):
        process = await asyncio.create_subprocess_exec(
            "pactl", "load-module", "module-null-sink", f"sink_name=screen{self.number}", env=self.env(), user=UID, group=UID,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )
        self.has_sound = await process.wait() == 0

    @property
    def width(self):
        return next(iter(self.parts.values()))[0]

    @property
    def height(self):
        return next(iter(self.parts.values()))[1]

    def left(self, part):
        left = 0
        for number, (width, _) in self.parts.items():
            if number == part:
                return left
            left += width
        raise ValueError("this screen was closed")

    async def stop(self):
        self.quiet()
        walls.take_down(self.number)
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
            self.goal[message["part"]] = fitting(message["width"], message["height"])
        self.inputs.put_nowait(message)

    async def _work(self):
        while True:
            m = await self.inputs.get()
            try:
                if m["op"] == "pointer":
                    if m["part"] not in self.parts:
                        continue
                    x, y = (max(0, min(limit - 1, int(m[axis]))) for axis, limit in zip("xy", self.parts[m["part"]]))
                    await self.arbiter.pointer(m["who"], self.left(m["part"]) + x, y, int(m["buttons"]) & 127)
                elif m["op"] == "key" and not (m["down"] and m.get("locked") and await self._typing_in(m["who"]) in m["locked"]):
                    await self.arbiter.key(m["who"], int(m["sym"]) & 0xFFFFFFFF, bool(m["down"]))
                elif m["op"] == "leave":
                    await self.arbiter.leave(m["who"])
                elif m["op"] == "resize":
                    if m["part"] in self.parts:
                        await self._resize({**self.parts, m["part"]: self.goal[m["part"]]})
            except Exception as problem:
                print("input failed:", repr(problem), flush=True)

    async def dragged(self):
        return await asyncio.to_thread(carry.dragged, self.display) if self.carrying else []

    async def open(self, paths):
        with open(f"{RUN}/{self.number}/bus") as source:
            bus = source.read().strip()
        for path in paths[:10]:
            await asyncio.create_subprocess_exec(
                "exo-open", files.inside_home(path), env={**self.env(), "DBUS_SESSION_BUS_ADDRESS": bus}, cwd=HOME, user=UID, group=UID, start_new_session=True,
                stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
            )

    async def pointer(self, x, y, buttons):
        if not buttons:
            self.carrying = False
        self.rfb.pointer(x, y, buttons)

    async def key(self, sym, down):
        self.rfb.key(sym, down)

    async def settle(self):
        await self.rfb.settle()

    async def focused(self):
        window = self.x.get_input_focus().focus
        return window.id if hasattr(window, "id") else None

    async def _typing_in(self, who):
        known = None if self.arbiter.typist == who else self.arbiter.focus.get(who)
        number = known or await self.focused()
        try:
            window = self.watch.create_resource_object("window", number)
            while (parent := window.query_tree().parent) and parent.id != self.root.id:
                window = parent
            middle = window.get_geometry().x + window.get_geometry().width // 2
        except (error.XError, AttributeError, TypeError):
            return None
        return next((part for part in reversed(self.parts) if middle >= self.left(part)), None)

    async def set_focus(self, window):
        self.x.create_resource_object("window", window).set_input_focus(X.RevertToParent, X.CurrentTime)
        self.x.sync()

    async def add_part(self, width, height):
        free = [part for part in range(MOST_PARTS) if part not in self.parts]
        if not free:
            raise ValueError(f"nobody can have more than {MOST_PARTS} screens")
        walls.draw(self.number, free[0])
        await self._hang([*self.parts, free[0]])
        await self._resize({**self.parts, free[0]: fitting(width, height)})
        self.tasks.append(asyncio.create_task(self._dock()))
        return free[0]

    async def remove_part(self, part):
        if part in self.parts and len(self.parts) > 1:
            await self._resize({number: size for number, size in self.parts.items() if number != part})
            walls.take_down(self.number, part)
            await self._hang(self.parts)
            self.tasks.append(asyncio.create_task(self._dock()))

    async def _hang(self, parts):
        if run := docks.helper(self):
            await walls.hang(run, self.number, parts)

    async def _dock(self):
        async with self.docking:
            count = len(self.parts)
            if count != self.docked:
                self.docked = count
                await docks.arrange(self, count)

    async def _resize(self, parts):
        async with self.shaping:
            if parts == self.parts:
                return
            active, windows, old = list(self.streams), self._places(), self.parts
            park(self.streams.values())
            for key in active:
                self.streams.pop(key).stop()
            wanted = self.rfb.resize(list(parts.values()))
            for tries in range(250):
                shape = self.x.screen().root.get_geometry()
                if (shape.width, shape.height) == wanted:
                    break
                if tries % 50 == 49:
                    self.rfb.resize(list(parts.values()))
                await asyncio.sleep(0.02)
            else:
                parts, wanted = old, None
            self.parts = parts
            if active:
                await self._calm()
            for part in old:
                self._watch([name for number, name in active if number == part], part)
            self.announce()
            if not wanted:
                raise RuntimeError("the screen could not change its size")
            if windows and len(old) > 1:
                self.loop.call_later(0.5, self._put_back, windows)

    async def _calm(self):
        """The old picture stays until the desktop has drawn itself in the new size, so nobody sees it flicker."""
        before, end = None, self.loop.time() + 0.7
        while self.loop.time() < end:
            await asyncio.sleep(0.06)
            now = await asyncio.to_thread(self._pixels)
            if now == before:
                return
            before = now

    def _pixels(self):
        connection = display.Display(self.display)
        try:
            size = connection.screen().root.get_geometry()
            return b"".join(connection.screen().root.get_image(0, y, size.width, 1, X.ZPixmap, 0xFFFFFFFF).data for y in range(4, size.height, 24))
        finally:
            connection.close()

    def _windows(self):
        atom = self.watch.intern_atom
        found = self.root.get_full_property(atom("_NET_CLIENT_LIST"), Xatom.WINDOW)
        for number in found.value if found else ():
            window = self.watch.create_resource_object("window", number)
            try:
                kind = window.get_full_property(atom("_NET_WM_WINDOW_TYPE"), Xatom.ATOM)
            except error.XError:
                continue
            if not kind or not {atom("_NET_WM_WINDOW_TYPE_DOCK"), atom("_NET_WM_WINDOW_TYPE_DESKTOP")} & set(kind.value):
                yield window

    def _frame(self, window):
        size, corner = window.get_geometry(), self.root.translate_coords(window, 0, 0)
        edges = window.get_full_property(self.watch.intern_atom("_NET_FRAME_EXTENTS"), Xatom.CARDINAL)
        left, right, top, _ = edges.value if edges else (0, 0, 0, 0)
        return corner.x - left, corner.y - top, size.width + left + right

    def _places(self):
        places = {}
        for window in self._windows():
            try:
                x, y, width = self._frame(window)
            except (error.XError, AttributeError):
                continue
            middle = x + width // 2
            part = next((p for p in reversed(self.parts) if middle >= self.left(p)), next(iter(self.parts)))
            places[window.id] = part, x - self.left(part), y
        return places

    def _put_back(self, places):
        atom = self.watch.intern_atom
        full = [atom("_NET_WM_STATE_MAXIMIZED_VERT"), atom("_NET_WM_STATE_MAXIMIZED_HORZ")]
        for window in self._windows():
            if window.id not in places:
                continue
            part, x, y = places[window.id]
            part = part if part in self.parts else next(iter(self.parts))
            try:
                now, _, width = self._frame(window)
                state = window.get_full_property(atom("_NET_WM_STATE"), Xatom.ATOM)
            except (error.XError, AttributeError):
                continue
            goal = self.left(part) + max(0, min(x, self.parts[part][0] - width))
            filled = bool(state) and full[0] in state.value
            if now == goal or filled and self.left(part) <= now + width // 2 < self.left(part) + self.parts[part][0]:
                continue
            if filled:
                self._ask(window, "_NET_WM_STATE", [0, *full, 1, 0])
            self._ask(window, "_NET_MOVERESIZE_WINDOW", [1 | 1 << 8 | 1 << 9 | 2 << 12, goal, max(0, y), 0, 0])
            if filled:
                self._ask(window, "_NET_WM_STATE", [1, *full, 1, 0])
        self.watch.flush()

    def _ask(self, window, name, data):
        message = xevent.ClientMessage(window=window, client_type=self.watch.intern_atom(name), data=(32, data))
        self.root.send_event(message, event_mask=X.SubstructureRedirectMask | X.SubstructureNotifyMask)

    def announce(self):
        self.emit(wire.pack_json({"op": "size", "screen": self.number, **self.sizes()}))

    def sizes(self):
        return {"parts": [{"part": part, "width": width, "height": height} for part, (width, height) in self.parts.items()]}

    def quiet(self):
        for part in range(MOST_PARTS):
            self.stream([], part)
        self.listen(False)

    def _watch(self, codecs, part):
        if part not in self.parts:
            codecs = []
        extra = [k for k in self.streams if k[0] == part and k[1] not in codecs]
        missing = [name for name in codecs if name in KINDS and (part, name) not in self.streams]
        if not extra and not missing:
            return
        # A recording locks the display for each picture. Opening another one in that moment would make both wait forever.
        running = list(self.streams.values())
        park(running)
        for key in extra:
            self.streams.pop(key).stop()
        for name in missing:
            kind = KINDS[name]
            region = (self.left(part), 0, *self.parts[part])
            self.streams[part, name] = VideoStream(self.display, name, lambda data, key, kind=kind: self._packet(kind, data, key, part), region, lambda: self.loop.call_soon_threadsafe(self._again, part))
        fresh = [self.streams[part, name] for name in missing]
        for stream in fresh:
            stream.open()
        for stream in fresh:
            stream.start()
        for stream in running:
            stream.resume()

    def _again(self, part):
        codecs = [name for number, name in self.streams if number == part]
        self._watch([], part)
        self._watch(codecs, part)

    def stream(self, codecs, part=0):
        self._watch(codecs, part)

    def listen(self, on):
        if on and self.has_sound and not self.audio:
            self.audio = AudioStream(PULSE, f"screen{self.number}.monitor", lambda data, key: self._packet(wire.AUDIO, data, key))
            self.audio.start()
        elif not on and self.audio:
            self.audio.stop()
            self.audio = None

    def _packet(self, kind, data, key, part=0):
        self.loop.call_soon_threadsafe(self.emit, wire.pack(kind, self.number + PART * part, bytes([key]) + data))

    def keyframe(self, part=0):
        for (number, _), stream in self.streams.items():
            if number == part:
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
                if e.selection == self.drag:
                    self.carrying = True
                else:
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
        for window in moved & self.rounded.keys():
            try:
                self._round(window)
            except (error.XError, AttributeError):
                continue
        if windows or moved:
            self.loop.call_later(0.3, self._show_hands)
        if windows and self.phone:
            self._fill_phone()

    def _find_round(self):
        found = self.root.get_full_property(self.watch.intern_atom("_NET_CLIENT_LIST"), Xatom.WINDOW)
        current = set(found.value) if found else set()
        self.rounded = {number: size for number, size in self.rounded.items() if number in current}
        for number in current - self.rounded.keys():
            window = self.watch.create_resource_object("window", number)
            try:
                name = window.get_wm_class() or ("", "")
            except error.XError:
                continue
            if name[1] in ("Xfce4-panel", "Wrapper-2.0"):
                window.change_attributes(event_mask=X.StructureNotifyMask)
                self._round_again(number)
                self.loop.call_later(0.8, self._round_again, number, True)

    def _round_again(self, number, known=False):
        if known and number not in self.rounded:
            return
        self.rounded[number] = None
        try:
            self._round(number)
        except (error.XError, AttributeError):
            pass

    def _show_hands(self):
        # The pointer turns into a hand over the bar at the bottom, its plugins are windows inside of it.
        def buttons(window):
            for child in window.query_tree().children:
                if (child.get_wm_class() or ("", ""))[1] == "Wrapper-2.0":
                    child.change_attributes(cursor=self.hand)
                buttons(child)

        for number in self.rounded if self.hand else ():
            try:
                buttons(self.watch.create_resource_object("window", number))
            except (error.XError, AttributeError):
                continue
        self.watch.flush()

    def open_menu(self, part):
        docks = []
        for number in self.rounded:
            window = self.watch.create_resource_object("window", number)
            try:
                place, size, name = self.root.translate_coords(window, 0, 0), window.get_geometry(), window.get_wm_class() or ("", "")
            except (error.XError, AttributeError):
                continue
            if name[1] == "Xfce4-panel" and self.left(part) <= place.x < self.left(part) + self.parts[part][0]:
                docks.append((place.x + 14 + size.height // 3, place.y + size.height // 2))
        for buttons in (0, 1, 0) if docks else ():
            self.rfb.pointer(*min(docks), buttons)

    def _round(self, number):
        window = self.watch.create_resource_object("window", number)
        size, widths = window.get_geometry(), {width for width, _ in self.parts.values()}
        if self.rounded.get(number) == (size.width, size.height, widths):
            return
        self.rounded[number] = (size.width, size.height, widths)
        kind = window.get_full_property(self.watch.intern_atom("_NET_WM_WINDOW_TYPE"), Xatom.ATOM)
        dock = bool(kind) and self.watch.intern_atom("_NET_WM_WINDOW_TYPE_DOCK") in kind.value
        gap, radius = (DOCK_GAP, DOCK_RADIUS) if dock else (0, MENU_RADIUS)
        plain = dock and size.width in widths or min(size.width, size.height - 2 * gap) < 2 * radius
        rows = [(0, 0, size.width, size.height)] if plain else round_rows(size.width, size.height - 2 * gap, radius, gap)
        if dock and not plain and size.width < 200:
            rows = [] if min(widths) < 720 else round_rows(size.width - gap, size.height - 2 * gap, radius, gap)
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
            self._ask(window, "_NET_WM_STATE", [1, atom("_NET_WM_STATE_MAXIMIZED_VERT"), atom("_NET_WM_STATE_MAXIMIZED_HORZ"), 1, 0])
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

    def capture(self, part=0):
        connection = display.Display(self.display)
        try:
            root = connection.screen().root
            size = root.get_geometry()
            left = self.left(part)
            width, height = min(size.width - left, self.parts[part][0]), min(size.height, self.parts[part][1])
            raw = root.get_image(left, 0, width, height, X.ZPixmap, 0xFFFFFFFF).data
            return Image.frombuffer("RGB", (width, height), raw, "raw", "BGRX", 0, 1)
        finally:
            connection.close()

    def thumbnail(self, part=0, width=320):
        picture = self.capture(part)
        picture.thumbnail((width, width))
        out = io.BytesIO()
        picture.save(out, "JPEG", quality=70)
        return base64.b64encode(out.getvalue()).decode()

    def describe(self):
        return {"screen": self.number, "person": self.person, **self.sizes(), "phone": self.phone, "since": time.time()}
