# Checks that Claude's actions become the right mouse and keyboard input.
import sys
import unittest

sys.path.insert(0, "/opt/cloudpc/agent")
from arbiter import Arbiter
from hands import Hands, key_syms


async def no_wait(_):
    pass


class Seat:
    width, height, parts = 1280, 800, {0: (1280, 800)}

    def __init__(self):
        self.log = []
        self.arbiter = Arbiter(self, sleep=no_wait)

    async def pointer(self, x, y, buttons):
        self.log.append((x, y, buttons))

    async def key(self, sym, down):
        self.log.append((sym, down))

    async def settle(self):
        pass

    async def focused(self):
        return None

    async def set_focus(self, window):
        pass


class HandsTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.seat = Seat()
        self.hands = Hands(self.seat, "claude", no_wait)

    async def test_click_moves_first_and_lets_go(self):
        await self.hands.act("left_click", {"coordinate": [40, 50]})
        self.assertEqual(self.seat.log[-1], (40, 50, 0))
        self.assertIn((40, 50, 1), self.seat.log)

    async def test_double_click_presses_twice(self):
        await self.hands.act("double_click", {"coordinate": [40, 50]})
        self.assertEqual(self.seat.log.count((40, 50, 1)), 2)

    async def test_held_key_is_released_after_a_click(self):
        await self.hands.act("left_click", {"coordinate": [1, 2], "text": "shift"})
        self.assertEqual([entry for entry in self.seat.log if len(entry) == 2], [(0xFFE1, True), (0xFFE1, False)])

    async def test_drag_ends_at_the_target(self):
        await self.hands.act("left_click_drag", {"start_coordinate": [10, 10], "coordinate": [100, 60]})
        self.assertEqual(self.seat.log[-2:], [(100, 60, 1), (100, 60, 0)])

    async def test_works_scaled_on_another_part(self):
        self.seat.parts, self.seat.left = {0: (1000, 700), 2: (2560, 1200)}, lambda part: 1000
        self.hands.look_at(2, 1280, 800)
        await self.hands.act("left_click", {"coordinate": [100, 50]})
        self.assertIn((1200, 100, 1), self.seat.log)
        with self.assertRaises(ValueError):
            await self.hands.act("left_click", {"coordinate": [100, 700]})

    async def test_typing_and_keys(self):
        await self.hands.act("type", {"text": "aß\n"})
        self.assertEqual([sym for sym, down in self.seat.log if down], [ord("a"), 0xDF, 0xFF0D])
        self.assertEqual(key_syms("ctrl+s"), [0xFFE3, ord("s")])
        self.assertEqual(key_syms("ctrl++"), [0xFFE3, ord("+")])
        with self.assertRaises(ValueError):
            key_syms("nothing_like_this")

    async def test_outside_the_screen_is_refused(self):
        with self.assertRaises(ValueError):
            await self.hands.act("left_click", {"coordinate": [1280, 5]})
        self.assertEqual(self.seat.log, [])

    async def test_scroll_uses_the_wheel(self):
        await self.hands.act("scroll", {"coordinate": [5, 5], "scroll_direction": "down", "scroll_amount": 3})
        self.assertEqual(self.seat.log.count((5, 5, 16)), 3)


if __name__ == "__main__":
    unittest.main()
