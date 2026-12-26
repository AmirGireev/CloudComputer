# Tests how two computers with the same PC find out who has the newer file.
import os
import shutil
import sys
import unittest

sys.path.insert(0, "/opt/cloudpc/agent")
import files
import twin

HOME = "/home/pc/twintest"


class TwinTest(unittest.TestCase):
    def setUp(self):
        self.books, self.homes = {}, {}
        shutil.rmtree(HOME, ignore_errors=True)
        for side in "ab":
            self.homes[side] = f"/tmp/twin-{side}"
            shutil.rmtree(self.homes[side], ignore_errors=True)
            os.makedirs(self.homes[side])
        self.side = None
        self.go("a")

    def tearDown(self):
        shutil.rmtree(HOME, ignore_errors=True)
        for path in [*self.homes.values(), "/tmp/twin-in"]:
            shutil.rmtree(path, ignore_errors=True)

    def go(self, side):
        if self.side == side:
            return
        if self.side:
            shutil.rmtree(self.homes[self.side])
            shutil.move(HOME, self.homes[self.side])
        shutil.move(self.homes[side], HOME)
        os.makedirs(self.homes[side])
        self.side, twin.BOOK = side, f"/tmp/book-{id(self)}-{side}.json"

    def write(self, name, text, at=None):
        path = f"{HOME}/{name}"
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as out:
            out.write(text)
        if at:
            os.utime(path, (at, at))

    def read(self):
        found = {}
        for top, folders, names in os.walk(HOME):
            for name in folders:
                found[os.path.relpath(os.path.join(top, name), HOME) + "/"] = None
            for name in names:
                with open(os.path.join(top, name)) as source:
                    found[os.path.relpath(os.path.join(top, name), HOME)] = source.read()
        return found

    def scan(self):
        paths = [os.path.join(top, name) for top, folders, names in os.walk(HOME) for name in folders + names]
        return twin.scan(paths)

    def pull(self, into, source):
        self.go(source)
        self.scan()
        news = twin.since(0)["entries"]
        shutil.rmtree("/tmp/twin-in", ignore_errors=True)
        shutil.copytree(HOME, f"/tmp/twin-in{HOME}")
        self.go(into)
        self.scan()
        self.assertTrue(all(w["path"].startswith(HOME) for w in twin.weigh(news)))
        return twin.absorb("/tmp/twin-in", news, into, source)

    def both(self):
        first = self.pull("b", "a")
        self.pull("a", "b")
        self.go("a")
        one = self.read()
        self.go("b")
        self.assertEqual(one, self.read())
        return one, first

    def test_changes_go_both_ways(self):
        self.write("x.txt", "1")
        self.write("deep/er/y.txt", "1")
        os.makedirs(f"{HOME}/empty")
        self.assertEqual(self.both()[0], {"x.txt": "1", "deep/": None, "deep/er/": None, "deep/er/y.txt": "1", "empty/": None})
        self.go("b")
        self.write("x.txt", "22")
        shutil.rmtree(f"{HOME}/deep")
        self.pull("a", "b")
        self.assertEqual(self.read(), {"x.txt": "22", "empty/": None})
        self.assertEqual(self.pull("b", "a")["changed"], 0)
        self.go("a")
        self.write("x.txt", "333")
        state, result = self.both()
        self.assertEqual((state["x.txt"], result["beside"]), ("333", []))

    def test_both_changed_the_same_file(self):
        self.write("plan.txt", "start")
        self.both()
        self.go("a")
        self.write("plan.txt", "from a", 2_000_000_000)
        self.go("b")
        self.write("plan.txt", "from b!", 2_000_000_100)
        state, _ = self.both()
        self.assertEqual(state, {"plan.txt": "from b!", "plan (a).txt": "from a"})
        self.assertEqual(self.both()[1]["changed"], 0)

    def test_a_change_beats_a_deletion(self):
        self.write("a.txt", "1")
        self.both()
        self.go("a")
        os.remove(f"{HOME}/a.txt")
        self.go("b")
        self.write("a.txt", "still needed")
        self.assertEqual(self.both()[0], {"a.txt": "still needed"})

    def test_same_content_is_no_clash(self):
        self.write("a.txt", "same")
        self.go("b")
        self.write("a.txt", "same")
        self.assertEqual(self.both()[0], {"a.txt": "same"})
        self.go("a")
        self.write("a.txt", "newer")
        self.assertEqual(self.both()[0], {"a.txt": "newer"})

    def test_a_file_changed_meanwhile_is_left_alone(self):
        self.write("a.txt", "1")
        self.both()
        self.go("a")
        self.write("a.txt", "22")
        self.scan()
        news = twin.since(0)["entries"]
        shutil.rmtree("/tmp/twin-in", ignore_errors=True)
        shutil.copytree(HOME, f"/tmp/twin-in{HOME}")
        self.go("b")
        self.write("a.txt", "typing right now")
        self.assertEqual(twin.absorb("/tmp/twin-in", news, "b", "a")["skipped"], 1)
        self.assertEqual(self.read(), {"a.txt": "typing right now"})

    def test_private_places_stay(self):
        for path in ("/home/pc/.cache/x", "/home/pc/.config/google-chrome/a", "/opt/cloudpc/agent/main.py", "/etc/passwd", "/home/pc/.config/tool/logs/a", "/home/pc/.config/xfce4/xfconf/xfce-perchannel-xml/xfce4-desktop.xml"):
            self.assertFalse(twin.wanted(path), path)
        for path in ("/home/pc/Desktop/a.txt", "/home/pc/.config/tool/settings.json", "/usr/local/bin/x"):
            self.assertTrue(twin.wanted(path), path)


if __name__ == "__main__":
    unittest.main()
