# Tests that people sharing a screen keep their own focus and never fight over the mouse.
import sys
import unittest

sys.path.insert(0, "/opt/cloudpc/agent")
from arbiter import Arbiter

SHIFT, CTRL = 0xFFE1, 0xFFE3


class Seat:
    def __init__(self):
        self.log, self.window = [], "none"

    async def pointer(self, x, y, buttons):
        self.log.append(("pointer", x, y, buttons))
        if buttons & 1:
            self.window = "left" if x < 100 else "right"

    async def key(self, sym, down):
        self.log.append((self.window, sym, down))

    async def settle(self):
        pass

    async def focused(self):
        return self.window

    async def set_focus(self, window):
        self.window = window


class ArbiterTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.now, self.seat = 0.0, Seat()

        async def sleep(seconds):
            self.now += seconds

        self.a = Arbiter(self.seat, lambda: self.now, sleep)

    async def click(self, who, x):
        self.assertTrue(await self.a.pointer(who, x, 5, 1))
        await self.a.pointer(who, x, 5, 0)

    async def test_two_people_type_into_their_own_windows(self):
        await self.click("ann", 10)
        await self.click("ben", 200)
        self.seat.log.clear()
        for _ in range(3):
            for who, sym in (("ann", 97), ("ben", 98)):
                await self.a.key(who, sym, True)
                await self.a.key(who, sym, False)
        self.assertEqual({e[:2] for e in self.seat.log}, {("left", 97), ("right", 98)})

    async def test_held_modifier_does_not_leak(self):
        await self.click("ann", 10)
        await self.click("ben", 200)
        await self.a.key("ann", SHIFT, True)
        self.seat.log.clear()
        await self.a.key("ben", 98, True)
        self.assertEqual(self.seat.log[0], ("left", SHIFT, False))
        await self.a.key("ben", 98, False)
        self.seat.log.clear()
        await self.a.key("ann", 97, True)
        self.assertEqual(self.seat.log, [("left", SHIFT, True), ("left", 97, True)])

    async def test_drag_is_not_interrupted(self):
        await self.a.pointer("ann", 10, 5, 1)
        self.assertFalse(await self.a.pointer("ben", 200, 5, 1))
        self.assertTrue(await self.a.pointer("ann", 50, 5, 1))
        await self.a.pointer("ann", 50, 5, 0)
        self.assertTrue(await self.a.pointer("ben", 200, 5, 1))

    async def test_hover_of_others_waits(self):
        await self.a.pointer("ann", 10, 5, 0)
        self.assertFalse(await self.a.pointer("ben", 200, 5, 0))
        self.now += 1
        self.assertTrue(await self.a.pointer("ben", 200, 5, 0))

    async def test_scrolling_keeps_the_other_person_typing(self):
        await self.click("ann", 10)
        await self.a.pointer("ben", 200, 5, 16)
        await self.a.pointer("ben", 200, 5, 0)
        self.assertEqual(self.a.typist, "ann")

    async def test_leaving_releases_everything(self):
        await self.a.pointer("ann", 10, 5, 1)
        await self.a.key("ann", CTRL, True)
        await self.a.leave("ann")
        self.assertIn(("pointer", 10, 5, 0), self.seat.log)
        self.assertEqual(self.seat.log[-1][1:], (CTRL, False))
        self.assertTrue(await self.a.pointer("ben", 200, 5, 1))


if __name__ == "__main__":
    unittest.main()
