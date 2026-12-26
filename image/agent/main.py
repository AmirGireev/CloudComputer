# Listens for the host and runs the screens, files and programs of this shared PC.
import asyncio
import base64
import os
import shutil
import signal
import sys

import card
import explain
import extras
import files
import found
import history
import incoming
import looks
import media
import twin
import walls
import wire
from hands import Hands
from screen import HOME, RUN, UID, Screen

TOKEN = os.environ["CLOUDPC_TOKEN"]
NAME = os.environ["CLOUDPC_ID"]
MAX_SCREENS = 8
VERSION = 10
SAVE_EVERY = int(os.environ.get("CLOUDPC_SAVE_EVERY", "300"))
NO_QUESTIONS = """<?xml version="1.0" encoding="UTF-8"?>
<channel name="displays" version="1.0">
  <property name="Notify" type="int" value="0"/>
</channel>
"""


class Agent:
    def __init__(self):
        self.screens, self.writer, self.lock, self.warmed = {}, None, asyncio.Lock(), None

    def emit(self, data):
        if self.writer and not self.writer.is_closing():
            self.writer.write(data)

    async def connected(self, reader, writer):
        try:
            hello = await asyncio.wait_for(wire.read(reader), 5)
            if hello.get("token") != TOKEN:
                return
            if "unpack" in hello:
                return await self.take_in(reader, writer, hello["unpack"])
            if self.writer:
                self.writer.close()
            self.writer = writer
            self.emit(wire.pack_json({"op": "ready", "version": VERSION, "screens": [s.describe() for s in self.screens.values()]}))
            while True:
                message = await wire.read(reader)
                screen = self.screens.get(message.get("screen"))
                if message["op"] in ("pointer", "key", "leave", "resize"):
                    if screen:
                        screen.push(message)
                else:
                    asyncio.create_task(self.answer(message, screen))
        except (asyncio.IncompleteReadError, asyncio.TimeoutError, ConnectionError, ValueError, KeyError):
            pass
        finally:
            if self.writer is writer:
                self.writer = None
                for screen in self.screens.values():
                    screen.quiet()
            writer.close()

    async def take_in(self, reader, writer, folder):
        try:
            await incoming.unpack(reader, folder)
            reply = {"op": "unpacked"}
        except Exception as problem:
            reply = {"op": "unpacked", "error": str(problem) or type(problem).__name__}
        writer.write(wire.pack_json(reply))
        await writer.drain()

    async def answer(self, message, screen):
        try:
            reply = {"result": await self.handle(message, screen)}
        except Exception as problem:
            reply = {"error": str(problem) or type(problem).__name__}
        if "id" in message:
            self.emit(wire.pack_json({"op": "reply", "id": message["id"], **reply}))

    async def handle(self, m, screen):
        op, work = m["op"], asyncio.to_thread
        if op == "screen":
            return await self.open_screen(m)
        if op == "screens":
            return [s.describe() for s in self.screens.values()]
        if op == "card":
            known = await work(card.use, m["programs"], m["picture"])
            media.pace.card = card.state["picture"]
            return known
        if op == "quality":
            if media.quality.use(m["name"]):
                for screen in self.screens.values():
                    screen.renew()
            return
        if op == "wall":
            walls.use(m["name"])
            return await work(walls.shown)
        if op == "list":
            return await work(files.listing, m["path"])
        if op == "install":
            done = await work(files.install, m["packages"], m.get("folder"))
            if m.get("desktop") and await work(looks.pin_programs, done["installed"]):
                for screen in list(self.screens.values())[:1]:
                    await screen.trust()
            return done
        if op == "installed":
            return sorted(await work(files.installed))
        if op == "changed":
            return await work(files.changed_files, m["paths"])
        if op == "newPackages":
            return await work(files.new_packages, m["name"])
        if op == "plan":
            return await work(lambda: explain.explained(files.merge_plan(m["folder"], m["branch"], m["paths"]), m["folder"], m["branch"]))
        if op == "merge":
            return await work(files.merge_apply, m["folder"], m["branch"], m["paths"], m["choices"], m["label"])
        if op == "mergedBefore":
            return await work(files.merged_before, m["branch"])
        if op == "forget":
            return await work(files.forget, m["branch"])
        if op == "scan":
            return await work(twin.scan, m["paths"])
        if op == "since":
            return await work(twin.since, m["number"])
        if op == "weigh":
            return await work(twin.weigh, m["entries"])
        if op == "absorb":
            return await work(twin.absorb, m["folder"], m["entries"], m["mine"], m["theirs"])
        if op == "save":
            return await self.save(m["label"], m.get("kind", "own"))
        if op == "saves":
            await self.save()
            return await work(history.listed)
        if op == "preview":
            return await work(history.preview, m["save"])
        if op == "picture":
            data = await work(history.picture, m["save"], m["person"])
            return data and base64.b64encode(data).decode()
        if op == "back":
            return await work(history.back, m["save"], m["label"])
        if op == "clean":
            return await work(files.clean, m["folder"])
        if not screen:
            raise ValueError("this screen is not open")
        if op == "dragged":
            return await screen.dragged()
        if op == "open":
            return await screen.open(m["paths"])
        if op == "stream":
            return screen.stream(m["codecs"], m["part"])
        if op == "sound":
            return screen.listen(m["on"])
        if op == "add":
            return await screen.add_part(m["width"], m["height"])
        if op == "remove":
            return await screen.remove_part(m["part"])
        if op == "menu":
            return screen.open_menu(m["part"])
        if op == "keyframe":
            return screen.keyframe(m["part"])
        if op == "shape":
            return screen.shape and screen.emit(wire.pack_json(screen.shape))
        if op == "paste":
            return await screen.paste(m["text"])
        if op == "thumb":
            return await work(screen.thumbnail, m["part"], m["width"])
        if op in ("act", "run"):
            hands = screen.hands.setdefault(m["who"], Hands(screen, m["who"]))
            if m.get("size"):
                hands.look_at(m["part"], *m["size"])
            return await (hands.act(m["name"], m["input"]) if op == "act" else hands.run(m["command"]))
        if op == "close":
            del self.screens[screen.number]
            return await screen.stop()
        raise ValueError(f"unknown request {op}")

    async def save(self, label=None, kind="auto"):
        if label is None:
            process = await asyncio.create_subprocess_exec("python3", history.__file__, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
            number = (await process.communicate())[0].decode().strip()
        else:
            number = await asyncio.to_thread(history.take, label, kind)
        for screen in list(self.screens.values()) if number else ():
            try:
                picture = base64.b64decode(await asyncio.to_thread(screen.thumbnail, 0, 640))
                await asyncio.to_thread(history.add_picture, number, screen.person, picture)
            except Exception:
                continue
        return number

    async def keep_saving(self):
        used = True
        while True:
            if used or self.screens:
                used = bool(self.screens)
                try:
                    await self.save()
                except Exception as problem:
                    print("could not save this moment:", problem, file=sys.stderr, flush=True)
            await asyncio.sleep(SAVE_EVERY)

    async def keep_looking(self):
        known = {}
        while True:
            if self.screens:
                try:
                    known = await asyncio.to_thread(found.refresh, known)
                except OSError as problem:
                    print("could not list the files:", problem, file=sys.stderr, flush=True)
            await asyncio.sleep(6 if self.screens else 1)

    async def open_screen(self, m):
        async with self.lock:
            for screen in self.screens.values():
                if screen.person == m["person"]:
                    screen.use_phone(m.get("phone", False))
                    return screen.describe()
            if len(self.screens) >= MAX_SCREENS:
                raise ValueError(f"this PC already has {MAX_SCREENS} screens open")
            if not self.screens:
                await asyncio.to_thread(looks.place)
            number = next(n for n in range(1, MAX_SCREENS + 1) if n not in self.screens)
            screen = Screen(number, m["person"], m["width"], m["height"], m.get("phone", False), self.emit)
            try:
                await screen.start()
            except Exception:
                screen.kill(signal.SIGKILL)
                raise
            self.screens[number] = screen
            if not self.warmed:
                self.warmed = await asyncio.create_subprocess_exec("python3", looks.__file__, "warm", stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
            return screen.describe()


async def main():
    shutil.rmtree(RUN, ignore_errors=True)
    os.makedirs(RUN)
    os.chown(RUN, UID, UID)
    os.makedirs(found.FOUND)
    for leftover in os.listdir("/tmp"):
        if leftover.startswith((".X", "dbus-")) or leftover.endswith(".log"):
            path = os.path.join("/tmp", leftover)
            shutil.rmtree(path) if os.path.isdir(path) and not os.path.islink(path) else os.remove(path)
    os.makedirs("/tmp/.X11-unix")
    os.chmod("/tmp/.X11-unix", 0o1777)
    with open("/etc/xdg/xfce4/xfconf/xfce-perchannel-xml/displays.xml", "w") as out:
        out.write(NO_QUESTIONS)
    files.remember_packages(NAME)
    try:
        looks.prepare()
        extras.renew()
    except Exception as problem:
        print("the look stays as it was:", problem, file=sys.stderr, flush=True)
    pulse = await asyncio.create_subprocess_exec(
        "pulseaudio", "--daemonize=no", "--exit-idle-time=-1", "--disallow-exit", "-n", "-L", f"module-native-protocol-unix auth-anonymous=1 socket={RUN}/sound",
        env={"HOME": HOME, "XDG_RUNTIME_DIR": RUN, "PATH": os.environ["PATH"]}, user=UID, group=UID, stderr=open("/tmp/sound.log", "w"),
    )
    agent = Agent()
    server = await asyncio.start_server(agent.connected, "0.0.0.0", 7000, limit=2**20)
    print("ready", flush=True)
    saving, looking = asyncio.create_task(agent.keep_saving()), asyncio.create_task(agent.keep_looking())
    stop = asyncio.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)
    await stop.wait()
    server.close()
    saving.cancel()
    looking.cancel()
    pulse.terminate()
    await asyncio.gather(*(s.stop() for s in agent.screens.values()), return_exceptions=True)


if __name__ == "__main__":
    asyncio.run(main())
