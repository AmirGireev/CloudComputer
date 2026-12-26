# Sends mouse, keyboard and size changes to one virtual screen over its VNC socket.
import asyncio
import struct

FENCE, DESKTOP_SIZE, EXTENDED_SIZE = -312, -223, -308


class RfbInput:
    def __init__(self):
        self.reader = self.writer = self.task = None
        self.fences, self.next_fence, self.can_fence = {}, 0, asyncio.Event()

    async def connect(self, path):
        self.reader, self.writer = await asyncio.open_unix_connection(path)
        await self.reader.readexactly(12)
        self.writer.write(b"RFB 003.008\n")
        await self.reader.readexactly((await self.reader.readexactly(1))[0])
        self.writer.write(b"\x01")
        if await self.reader.readexactly(4) != b"\0\0\0\0":
            raise ConnectionError("screen refused the connection")
        self.writer.write(b"\x01")
        head = await self.reader.readexactly(24)
        await self.reader.readexactly(struct.unpack(">I", head[20:])[0])
        self.writer.write(struct.pack(">BxHiiii", 2, 4, 0, DESKTOP_SIZE, EXTENDED_SIZE, FENCE))
        self.task = asyncio.create_task(self._listen())

    def pointer(self, x, y, buttons):
        self.writer.write(struct.pack(">BBHH", 5, buttons & 255, x, y))

    def key(self, sym, down):
        self.writer.write(struct.pack(">BBxxI", 4, int(down), sym))

    def resize(self, monitors):
        width, height = sum(w for w, _ in monitors), max(h for _, h in monitors)
        self.writer.write(struct.pack(">BxHHBx", 251, width, height, len(monitors)))
        left = 0
        for number, (w, h) in enumerate(monitors):
            self.writer.write(struct.pack(">IHHHHI", number, left, 0, w, h, 0))
            left += w
        return width, height

    async def settle(self):
        if not self.can_fence.is_set():
            await asyncio.sleep(0.01)
            return
        self.next_fence = (self.next_fence + 1) % 2**32
        tag = struct.pack(">I", self.next_fence)
        done = self.fences[tag] = asyncio.get_running_loop().create_future()
        self.writer.write(struct.pack(">BxxxIB", 248, 0x80000001, 4) + tag)
        try:
            await asyncio.wait_for(done, 0.5)
        except asyncio.TimeoutError:
            pass
        finally:
            self.fences.pop(tag, None)

    async def _listen(self):
        read = self.reader.readexactly
        while True:
            kind = (await read(1))[0]
            if kind == 0:
                for _ in range(struct.unpack(">xH", await read(3))[0]):
                    encoding = struct.unpack(">8xi", await read(12))[0]
                    if encoding == EXTENDED_SIZE:
                        await read(3 + 16 * (await read(1))[0])
            elif kind == 1:
                await read(6 * struct.unpack(">x2xH", await read(5))[0])
            elif kind == 3:
                await read(struct.unpack(">3xI", await read(7))[0])
            elif kind == 248:
                flags, size = struct.unpack(">3xIB", await read(8))
                body = await read(size)
                if flags & 0x80000000:
                    self.can_fence.set()
                    self.writer.write(struct.pack(">BxxxIB", 248, flags & 0x7FFFFFFF & 7, size) + body)
                elif body in self.fences and not self.fences[body].done():
                    self.fences[body].set_result(None)

    def close(self):
        if self.task:
            self.task.cancel()
        if self.writer:
            self.writer.close()
