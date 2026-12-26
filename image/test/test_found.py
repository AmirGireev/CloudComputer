# Tests finding files for the search in the dock and reading what is being dragged.
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, "/opt/cloudpc/agent")
import carry
import found


class FoundTest(unittest.TestCase):
    def setUp(self):
        self.top, self.goal = tempfile.TemporaryDirectory(), tempfile.TemporaryDirectory()
        self.addCleanup(self.top.cleanup)
        self.addCleanup(self.goal.cleanup)

    def put(self, name):
        path = f"{self.top.name}/{name}"
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "w").close()
        return path

    def entries(self):
        return [Path(self.goal.name, name).read_text() for name in sorted(os.listdir(self.goal.name))]

    def test_lists_files_and_forgets_deleted_ones(self):
        note = self.put('Uni/Mathe 100% "x".pdf')
        self.put(".secret/key")
        self.put("Desktop/app.desktop")
        self.put("web/node_modules/a/b.js")
        known = found.refresh({}, self.top.name, self.goal.name)
        self.assertEqual({os.path.relpath(path, self.top.name) for path in known}, {"Uni", 'Uni/Mathe 100% "x".pdf', "Desktop", "web", "web/node_modules"})
        text = next(entry for entry in self.entries() if "Mathe" in entry)
        self.assertIn("Comment=Uni\n", text)
        self.assertIn("Mathe%%20100%%25%%20%%22x%%22.pdf\n", text)
        os.remove(note)
        found.refresh(known, self.top.name, self.goal.name)
        self.assertFalse(any("Mathe" in entry for entry in self.entries()))

    def test_only_files_of_the_home_folder_can_be_dragged_out(self):
        with mock.patch.object(carry, "HOME", self.top.name):
            self.put("a b.txt")
            self.put("app.desktop")
            lines = [f"file://{self.top.name}/a%20b.txt", f"file://{self.top.name}/app.desktop", f"file://{self.top.name}/../../etc/passwd", "file:///etc/passwd", "https://example.com/x", f"file://{self.top.name}/gone"]
            self.assertEqual(carry.chosen("\r\n".join(lines)), [{"path": "a b.txt", "name": "a b.txt", "folder": False}])


if __name__ == "__main__":
    unittest.main()
