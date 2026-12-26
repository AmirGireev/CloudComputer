# Tests merging a branch file by file, including conflicts and paths that must stay private.
import os
import sys
import tempfile
import unittest

sys.path.insert(0, "/opt/cloudpc/agent")
import files

LINES = "".join(f"{n}\n" for n in range(20))


class FilesTest(unittest.TestCase):
    def setUp(self):
        os.makedirs("/srv/t", exist_ok=True)
        self.home = tempfile.TemporaryDirectory(dir="/srv/t")
        self.stage = tempfile.TemporaryDirectory()
        self.addCleanup(self.home.cleanup)
        self.addCleanup(self.stage.cleanup)
        self.paths = []
        self.addCleanup(files.forget, "ab12")

    def file(self, name, ours, base, theirs):
        path = f"{self.home.name}/{name}"
        self.paths.append(path)
        for place, data in (("", ours), (f"{self.stage.name}/base", base), (f"{self.stage.name}/theirs", theirs)):
            if data is not None:
                os.makedirs(os.path.dirname(place + path), exist_ok=True)
                with open(place + path, "wb") as out:
                    out.write(data if isinstance(data, bytes) else data.encode())
        return path

    def read(self, path):
        with open(path) as source:
            return source.read()

    def test_every_case(self):
        merged = self.file("both.txt", LINES.replace("18\n", "main\n"), LINES, LINES.replace("3\n", "branch\n", 1))
        added = self.file("deep/new.txt", None, None, "hi")
        changed = self.file("only-branch.txt", "a", "a", "b")
        mine = self.file("only-main.txt", "b", "a", "a")
        gone = self.file("gone.txt", "a", "a", None)
        clash = self.file("clash.txt", "main", "old", "branch")
        picture = self.file("picture.png", b"\0m", b"\0o", b"\0b")
        plan = {entry["path"]: entry["action"] for entry in files.merge_plan(self.stage.name, "ab12", self.paths)}
        self.assertEqual(plan, {merged: "merge", added: "add", changed: "change", gone: "delete", clash: "conflict", picture: "conflict"})
        counts = files.merge_apply(self.stage.name, "ab12", self.paths, {picture: "theirs"}, "Ann's try")
        self.assertEqual(counts["skipped"], [])
        self.assertEqual(counts["counts"], {"add": 1, "change": 1, "merge": 1, "delete": 1, "conflict": 2})
        self.assertIn("main", self.read(merged))
        self.assertIn("branch", self.read(merged))
        self.assertEqual((self.read(added), self.read(changed), self.read(mine)), ("hi", "b", "b"))
        self.assertFalse(os.path.exists(gone))
        self.assertEqual(self.read(clash), "main")
        self.assertEqual(self.read(files.beside(clash, "x").replace("(x)", "(Anns try)")), "branch")
        self.assertEqual(files.content(picture), b"\0b")

    def again(self, path, ours, theirs):
        for place, data in ((path, ours), (f"{self.stage.name}/theirs{path}", theirs)):
            if data is None:
                if os.path.exists(place):
                    os.remove(place)
            else:
                os.makedirs(os.path.dirname(place), exist_ok=True)
                with open(place, "w") as out:
                    out.write(data)

    def test_second_merge_starts_from_the_first(self):
        path = self.file("a.txt", "1\n", "1\n", "2\n")
        files.merge_apply(self.stage.name, "ab12", self.paths, {}, "b")
        self.assertEqual(files.merged_before("ab12"), [path])
        self.again(path, "2\n", "3\n")
        self.assertEqual(files.merge_plan(self.stage.name, "ab12", self.paths), [{"path": path, "action": "change"}])
        files.merge_apply(self.stage.name, "ab12", self.paths, {}, "b")
        self.again(path, "3\n", None)
        self.assertEqual(files.merge_plan(self.stage.name, "ab12", self.paths), [{"path": path, "action": "delete"}])
        files.merge_apply(self.stage.name, "ab12", self.paths, {}, "b")
        self.again(path, None, "4\n")
        self.assertEqual(files.merge_plan(self.stage.name, "ab12", self.paths), [{"path": path, "action": "add"}])

    def test_deleted_folder(self):
        one = self.file("trip/one.txt", "a", "a", None)
        two = self.file("trip/deep/two.txt", "changed", "b", None)
        folder = os.path.dirname(one)
        plan = {entry["path"]: entry["action"] for entry in files.merge_plan(self.stage.name, "ab12", [folder])}
        self.assertEqual(plan, {one: "delete", two: "conflict"})
        done = files.merge_apply(self.stage.name, "ab12", [folder], {two: "theirs"}, "b")
        self.assertEqual(done["skipped"], [])
        self.assertFalse(os.path.exists(folder))

    def test_folder_in_the_way_is_skipped(self):
        path = self.file("thing", None, None, "file")
        os.makedirs(path)
        done = files.merge_apply(self.stage.name, "ab12", self.paths, {path: "theirs"}, "b")
        self.assertEqual(done["skipped"], [path])
        self.assertTrue(os.path.isdir(path))

    def test_deleted_against_changed(self):
        path = self.file("a.txt", "new", "old", None)
        plan = files.merge_plan(self.stage.name, "ab12", self.paths)
        self.assertTrue(plan[0]["theirsGone"])
        files.merge_apply(self.stage.name, "ab12", self.paths, {path: "ours"}, "b")
        self.assertEqual(self.read(path), "new")
        files.forget("ab12")
        files.merge_apply(self.stage.name, "ab12", self.paths, {path: "theirs"}, "b")
        self.assertFalse(os.path.exists(path))

    def test_private_places(self):
        for path in ("/home/pc/.mozilla/x", "/home/pc/.cache/x", "/home/pc/.config/xfce4/panel", "/home/pc/.config/wordcraft/config.toml", "/home/pc/.config/wordcraft/logs/wordcraft.log", "/home/pc/.local/share/other/state.db",
                     "/home/pc/.python_history", "/home/pc/.vscode/extensions/extensions.json", "/home/pc/.tool/logs/a", "/etc/passwd", "/opt/cloudpc/agent/main.py", "/home/pcx/a"):
            self.assertFalse(files.shared_path(path), path)
        for path in ("/home/pc/a", "/home/pc/.bashrc", "/home/pc/.local/bin/x", "/home/pc/.local/share/fonts/a.ttf", "/home/pc/project/logs/a.log", "/home/pc/project/.config/a", "/opt/tool/x", "/usr/local/bin/x"):
            self.assertTrue(files.shared_path(path), path)

    def test_outside_home_is_refused(self):
        for path in ("../../etc", "../pcx"):
            with self.assertRaises(ValueError):
                files.inside_home(path)
        self.assertEqual(files.inside_home("/Desktop"), "/home/pc/Desktop")

    def test_program_names_are_checked(self):
        self.assertEqual(files.install(["--help", "a b", "$(x)"]), {"installed": [], "failed": []})


if __name__ == "__main__":
    unittest.main()
