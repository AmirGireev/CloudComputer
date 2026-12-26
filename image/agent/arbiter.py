# Lets several people use one screen by giving each their own keyboard focus and taking turns on the mouse.
import asyncio
import time

MODIFIERS = {0xFFE1, 0xFFE2, 0xFFE3, 0xFFE4, 0xFFE7, 0xFFE8, 0xFFE9, 0xFFEA, 0xFFEB, 0xFFEC, 0xFE03, 0xFF7E}
HOVER_HOLD = 0.6
CLICK_SETTLE = 0.15


class Arbiter:
    def __init__(self, seat, clock=time.monotonic, sleep=asyncio.sleep):
        self.seat, self.clock, self.sleep = seat, clock, sleep
        self.held, self.focus = {}, {}
        self.typist = self.mouse = self.dragging = None
        self.mouse_time = self.press_time = float("-inf")
        self.buttons, self.position = 0, None
        self.lock = asyncio.Lock()

    async def pointer(self, who, x, y, buttons):
        async with self.lock:
            return await self._pointer(who, x, y, buttons)

    async def key(self, who, sym, down):
        async with self.lock:
            await self._key(who, sym, down)

    async def leave(self, who):
        async with self.lock:
            await self._leave(who)

    async def _pointer(self, who, x, y, buttons):
        now = self.clock()
        if self.dragging not in (None, who):
            return False
        pressed = buttons & ~self.buttons
        if not pressed and self.dragging is None and self.mouse not in (None, who) and now - self.mouse_time < HOVER_HOLD:
            return False
        if pressed:
            if pressed & 7 and self.typist != who:
                await self._switch(who, restore=False)
            if self.position != (x, y):
                await self.seat.pointer(x, y, self.buttons)
            if pressed & 7:
                self.press_time = self.clock()
        await self.seat.pointer(x, y, buttons)
        self.mouse, self.mouse_time = who, self.clock()
        self.position, self.buttons = (x, y), buttons
        self.dragging = who if buttons else None
        return True

    async def _key(self, who, sym, down):
        held = self.held.setdefault(who, [])
        if down:
            if self.typist != who:
                await self._switch(who, restore=True)
            if sym not in held:
                held.append(sym)
            await self.seat.key(sym, True)
        elif sym in held:
            held.remove(sym)
            if self.typist == who:
                await self.seat.key(sym, False)

    async def _leave(self, who):
        if self.dragging == who:
            await self.seat.pointer(*self.position, 0)
            self.dragging, self.buttons = None, 0
        for sym in list(self.held.get(who, [])):
            await self._key(who, sym, False)
        self.held.pop(who, None)
        self.focus.pop(who, None)
        if self.typist == who:
            self.typist = None
        if self.mouse == who:
            self.mouse = None

    async def _switch(self, who, restore):
        old = self.typist
        if old is not None:
            for sym in reversed(self.held.get(old, [])):
                await self.seat.key(sym, False)
            wait = CLICK_SETTLE - (self.clock() - self.press_time)
            if wait > 0:
                await self.sleep(wait)
            await self.seat.settle()
            self.focus[old] = await self.seat.focused()
        self.typist = who
        target = self.focus.get(who)
        if restore and target is not None and target != self.focus.get(old):
            await self.seat.set_focus(target)
        for sym in self.held.get(who, []):
            if sym in MODIFIERS:
                await self.seat.key(sym, True)
