# Tests saving moments of a PC and going back to them.
import os
import pathlib
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, "/opt/cloudpc/agent")
import files
import history


class HistoryTest(unittest.TestCase):
    def setUp(self):
        self.top, self.store = tempfile.mkdtemp(dir="/srv"), tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.top)
        self.addCleanup(shutil.rmtree, self.store)
        self.packages, self.asked = {"base"}, []
        self.old = history.STORE, files.SHARED, files.installed, files.install, history.subprocess.run
        history.STORE, files.SHARED = self.store, (self.top,)
        files.installed = lambda: set(self.packages)
        files.install = lambda names: self.packages.update(names)
        history.subprocess = type("Fake", (), {"run": self.removed})

    def tearDown(self):
        import subprocess
        history.subprocess = subprocess
        history.STORE, files.SHARED, files.installed, files.install, _ = self.old

    def removed(self, command, **_):
        self.asked.append(command)
        self.packages -= set(command)

    def put(self, name, text, mode=0o644):
        path = f"{self.top}/{name}"
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as out:
            out.write(text)
        os.chmod(path, mode)
        return path

    def seen(self):
        found = {}
        for folder, folders, names in os.walk(self.top):
            for name in folders + names:
                path = os.path.join(folder, name)
                info = os.lstat(path)
                what = os.readlink(path) if os.path.islink(path) else "" if os.path.isdir(path) else pathlib.Path(path).read_text()
                found[path] = what, info.st_mode, info.st_uid
        return found

    def test_back_and_forth(self):
        text, tool, gone = self.put("notes.txt", "one"), self.put("bin/tool", "run", 0o755), self.put("deep/down/old.txt", "old")
        os.symlink("notes.txt", f"{self.top}/link")
        os.mkdir(f"{self.top}/empty")
        os.chown(gone, 1000, 1000)
        first, before = history.take(), self.seen()
        self.put("notes.txt", "two")
        self.put("new/folder/file.txt", "new")
        os.chmod(tool, 0o600)
        shutil.rmtree(f"{self.top}/deep")
        os.rmdir(f"{self.top}/empty")
        os.remove(f"{self.top}/link")
        os.mkdir(f"{self.top}/link")
        self.packages = {"base", "added"}
        after = self.seen()
        self.assertNotEqual(before, after)
        history.take()
        plan = history.preview(first)
        self.assertEqual({entry["path"][len(self.top) + 1:]: entry["how"] for entry in plan["files"]}, {
            "notes.txt": "changes", "new/folder/file.txt": "goes away", "bin/tool": "changes", "deep/down/old.txt": "comes back"})
        self.assertEqual((plan["removes"], plan["installs"]), (["added"], []))
        done = history.back(first, "one")
        self.assertEqual(self.seen(), before)
        self.assertEqual((done["failed"], done["programs"], self.packages), ([], [], {"base"}))
        undo = next(save for save in history.listed() if save["label"] == "Before going back to one")
        history.back(undo["id"], "two")
        self.assertEqual(self.seen(), after)
        self.assertEqual(self.packages, {"base", "added"})
        self.assertEqual(text, f"{self.top}/notes.txt")

    def test_nothing_new_is_not_saved_again(self):
        self.put("a.txt", "a")
        first = history.take()
        self.assertEqual(history.take(), first)
        self.assertNotEqual(history.take("My name", "own"), first)
        self.assertEqual([save["label"] for save in history.listed()], ["", "My name"])

    def test_same_size_and_time_is_noticed(self):
        path = self.put("a.txt", "aaaa")
        info = os.stat(path)
        history.take()
        self.put("a.txt", "bbbb")
        os.utime(path, ns=(info.st_atime_ns, info.st_mtime_ns))
        history.take()
        self.assertEqual(len(history.listed()), 2)

    def test_private_places_stay_untouched(self):
        self.put("node_modules/x/index.js", "x")
        self.put("a.txt", "a")
        first = history.take()
        self.put("node_modules/x/index.js", "y")
        self.put("a.txt", "b")
        history.take()
        history.back(first, "one")
        with open(f"{self.top}/node_modules/x/index.js") as source:
            self.assertEqual(source.read(), "y")

    def test_old_moments_are_thinned_and_their_space_is_freed(self):
        now, minute = 1_800_000_000_000, 60_000
        for number in range(3):
            self.put("a.txt", f"text {number}")
            history.take()
        saves = history.listed()
        ages = (20 * 24 * 60, 30 * 60, 1)
        for save, age in zip(saves, ages):
            save["at"] = now - age * minute
        history.remember(history.thin(saves))
        self.assertEqual([save["at"] for save in history.listed()], [now - age * minute for age in ages[1:]])
        self.assertEqual(sum(len(names) for _, _, names in os.walk(f"{self.store}/objects")), 2)
        many = [{"id": str(n), "at": now - n * 5 * minute, "label": "", "state": saves[2]["state"]} for n in range(12 * 20, -1, -1)]
        kept = [(now - save["at"]) // minute for save in history.thin(many)]
        self.assertEqual(sum(age < 180 for age in kept), 36)
        self.assertLessEqual(sum(age >= 180 for age in kept), 36)

    def test_the_oldest_go_when_the_space_is_full(self):
        for letter in "abc":
            self.put("a.txt", letter * 1000)
            history.take()
        most, history.MOST = history.MOST, 2100
        try:
            self.assertEqual(len(history.sweep(history.listed())), 2)
        finally:
            history.MOST = most


if __name__ == "__main__":
    unittest.main()
