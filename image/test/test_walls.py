# Checks that a PC keeps its one background and a chosen picture stays.
import base64
import io
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, "/opt/cloudpc/agent")
import walls


class WallsTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        saved = patch.object(walls, "SAVED", f"{self.folder.name}/xfce4-desktop.xml")
        saved.start()
        self.addCleanup(saved.stop)
        walls.own["name"] = ""

    def save(self, path):
        folders, text = walls.picture(0).strip("/").split("/"), ""
        for name in reversed(folders):
            text = f'<property name="{name}" type="string" value="{path}"/>' if not text else f'<property name="{name}" type="empty">{text}</property>'
        with open(walls.SAVED, "w") as out:
            out.write(f'<?xml version="1.0" encoding="UTF-8"?>\n\n<channel name="xfce4-desktop" version="1.0">{text}</channel>\n')

    def test_a_pc_keeps_its_background(self):
        walls.use("city")
        self.assertIn(f"{walls.DRAWN}city.jpg", walls.begin())
        self.assertEqual(walls.shown(), {"name": "city"})
        self.save(f"{walls.DRAWN}city.jpg")
        walls.use("dunes")
        self.assertNotIn("last-image", walls.begin())
        self.assertEqual(walls.shown(), {"name": "city"})

    def test_a_chosen_picture_stays_and_is_told(self):
        walls.use("dunes")
        self.save(f"{walls.looks.LOOK}/walls/city.jpg")
        self.assertNotIn("last-image", walls.begin())
        self.assertEqual(walls.shown(), {"name": "city"})
        path = f"{self.folder.name}/mine.png"
        picture = Image.new("RGB", (3000, 2000), (10, 200, 30))
        picture.save(path)
        self.save(path)
        self.assertNotIn("last-image", walls.begin())
        told = walls.shown()
        self.assertEqual((told["name"], Image.open(io.BytesIO(base64.b64decode(told["picture"]))).size), ("", (960, 640)))

    def test_an_unknown_or_missing_picture_is_replaced(self):
        walls.use("dunes")
        for path in (walls.FIRST, f"{walls.looks.LOOK}/walls/planet.jpg", f"{walls.DRAWN}planet.jpg"):
            self.save(path)
            self.assertIn(f"{walls.DRAWN}dunes.jpg", walls.begin())
        walls.use("nonsense")
        self.assertNotIn("last-image", walls.begin())

    def test_the_host_and_the_pc_know_the_same_pictures(self):
        self.assertEqual(walls.names(), [f"{name}.jpg" for name in ("aurora", "balloons", "city", "dunes", "forest", "ridges", "shore", "village", "whale")])

    def test_the_trash_is_put_on_the_desktop_once(self):
        self.assertIn("show-trash", walls.begin())
        self.save(walls.TRASH)
        self.assertNotIn("show-trash", walls.begin())

    async def test_only_what_is_wrong_is_changed(self):
        values = {walls.picture(0): "/home/pc/cat.png", walls.picture(1): walls.FIRST}

        async def run(*command):
            path = command[4]
            if "-s" in command:
                values[path] = command[-1]
            return values.get(path, "")

        walls.use("dunes")
        await walls.hang(run, [0, 2, 3])
        self.assertEqual([values[walls.picture(n)] for n in range(3)], ["/home/pc/cat.png", *[f"{walls.DRAWN}dunes.jpg"] * 2])


if __name__ == "__main__":
    unittest.main()
