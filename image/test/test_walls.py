# Checks that every screen gets its own random background and a chosen picture stays.
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, "/opt/cloudpc/agent")

import walls


class WallsTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        saved = patch.object(walls, "SAVED", f"{self.folder.name}/xfce4-desktop.xml")
        saved.start()
        self.addCleanup(saved.stop)
        walls.hanging.clear()

    def save(self, path):
        folders, text = walls.picture(0).strip("/").split("/"), ""
        for name in reversed(folders):
            text = f'<property name="{name}" type="string" value="{path}"/>' if not text else f'<property name="{name}" type="empty">{text}</property>'
        with open(walls.SAVED, "w") as out:
            out.write(f'<?xml version="1.0" encoding="UTF-8"?>\n\n<channel name="xfce4-desktop" version="1.0">{text}</channel>\n')

    def test_every_picture_comes_and_never_twice_in_a_row(self):
        seen, last = set(), ""
        for _ in range(200):
            command = walls.begin(1)
            now = walls.hanging[1, 0]
            self.assertIn(f"{walls.DRAWN}{now}; ", command)
            self.assertNotEqual(now, last)
            seen.add(now)
            last = now
            self.save(walls.DRAWN + now)
            walls.take_down(1)
        self.assertEqual(seen, set(walls.names()))
        self.assertGreaterEqual(len(seen), 8)

    def test_screens_that_are_open_together_differ(self):
        for screen in (1, 2):
            walls.begin(screen)
            for part in (1, 2, 3):
                walls.draw(screen, part)
        self.assertEqual(len(set(walls.hanging.values())), 8)
        for part in range(9):
            walls.draw(3, part)
        walls.take_down(1, 2)
        self.assertNotIn((1, 2), walls.hanging)

    def test_a_chosen_picture_stays(self):
        for chosen in ("/home/pc/cat.png", f"{walls.looks.LOOK}/walls/city.jpg"):
            self.save(chosen)
            self.assertNotIn(walls.DRAWN, walls.begin(1))
            self.assertEqual(walls.hanging, {})
        self.save(walls.FIRST)
        self.assertIn(walls.DRAWN, walls.begin(1))

    def test_a_picture_that_no_longer_exists_is_replaced(self):
        self.save(f"{walls.looks.LOOK}/walls/planet.jpg")
        self.assertIn(walls.DRAWN, walls.begin(1))

    def test_the_trash_is_put_on_the_desktop_once(self):
        self.assertIn("show-trash", walls.begin(1))
        self.save(walls.TRASH)
        self.assertNotIn("show-trash", walls.begin(1))

    async def test_only_what_is_wrong_is_changed(self):
        values = {walls.picture(0): "/home/pc/cat.png", walls.picture(1): walls.FIRST}

        async def run(*command):
            path = command[4]
            if "-s" in command:
                values[path] = command[-1]
            return values.get(path, "")

        for part in (0, 2, 3):
            walls.draw(1, part)
        await walls.hang(run, 1, [0, 2, 3])
        self.assertEqual([values[walls.picture(n)] for n in range(3)], ["/home/pc/cat.png", walls.DRAWN + walls.hanging[1, 2], walls.DRAWN + walls.hanging[1, 3]])


if __name__ == "__main__":
    unittest.main()
