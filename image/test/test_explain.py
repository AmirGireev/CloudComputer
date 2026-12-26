# Tests that differences in documents, tables, pictures and code become readable words.
import io
import os
import sys
import tempfile
import unittest
import zipfile

from PIL import Image

sys.path.insert(0, "/opt/cloudpc/agent")
import explain
import files

WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"


def packed(**parts):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name, text in parts.items():
            archive.writestr(name.replace("__", "/") + ".xml", text)
    return out.getvalue()


def letter(*lines):
    return packed(word__document=f'<w:document xmlns:w="{WORD}"><w:body>' + "".join(f"<w:p><w:r><w:t>{line}</w:t></w:r></w:p>" for line in lines) + "</w:body></w:document>")


def table(**values):
    cells = "".join(f'<c r="{place}"><v>{value}</v></c>' for place, value in values.items())
    return packed(xl__workbook="<w/>", xl__worksheets__sheet1=f'<worksheet xmlns="{SHEET}"><sheetData><row>{cells}</row></sheetData></worksheet>')


def picture(color):
    out = io.BytesIO()
    Image.new("RGB", (900, 600), color).save(out, "PNG")
    return out.getvalue()


class ExplainTest(unittest.TestCase):
    def setUp(self):
        self.home, self.stage = (tempfile.TemporaryDirectory(dir=where) for where in ("/srv", None))
        self.addCleanup(self.home.cleanup)
        self.addCleanup(self.stage.cleanup)

    def entry(self, name, ours, base, theirs):
        path = f"{self.home.name}/{name}"
        for place, data in ((path, ours), (f"{self.stage.name}/base{path}", base), (f"{self.stage.name}/theirs{path}", theirs)):
            if data is not None:
                os.makedirs(os.path.dirname(place), exist_ok=True)
                with open(place, "wb") as out:
                    out.write(data)
        plan = explain.explained(files.merge_plan(self.stage.name, "ab12", [path]), self.stage.name, "ab12")
        return plan[0]

    def test_document_changed_on_both_sides(self):
        entry = self.entry("a.docx", letter("Hello", "Ann was here"), letter("Hello"), letter("Bye"))
        self.assertEqual(entry["action"], "conflict")
        self.assertEqual((entry["ours"]["more"], entry["ours"]["less"]), (["Ann was here"], []))
        self.assertEqual((entry["theirs"]["more"], entry["theirs"]["less"]), (["Bye"], ["Hello"]))
        self.assertFalse(entry["isNew"])

    def test_table_names_the_cell(self):
        entry = self.entry("a.xlsx", table(A1=1, B2=12), table(A1=1, B2=12), table(A1=1, B2=14))
        self.assertEqual((entry["action"], entry["theirs"]["more"], entry["theirs"]["less"]), ("change", ["B2: 14"], ["B2: 12"]))

    def test_data_becomes_readable(self):
        entry = self.entry("a.json", b'{"name":"shop","port":3000}', None, b'{"name":"shop","port":4000,"tags":["a",{"on":true}],"none":[]}')
        self.assertEqual(entry["ours"]["more"], ["port: 3000"])
        self.assertEqual(entry["theirs"]["more"], ["port: 4000", "tags › 1: a", "tags › 2 › on: yes", "none: empty"])

    def test_picture_is_small(self):
        entry = self.entry("a.png", picture("red"), None, picture("blue"))
        self.assertTrue(entry["isNew"])
        for side in ("ours", "theirs"):
            self.assertTrue(entry[side]["picture"].startswith("data:image/webp;base64,"))
            self.assertLess(len(entry[side]["picture"]), 5000)

    def test_long_lines_and_many_lines_are_cut(self):
        entry = self.entry("a.json", None, None, "\n".join("x" * 500 for _ in range(40)).encode())
        self.assertEqual((len(entry["theirs"]["more"]), entry["theirs"]["added"], len(entry["theirs"]["more"][0])), (8, 40, 200))

    def test_broken_and_unknown_files(self):
        self.assertNotIn("more", self.entry("a.docx", None, None, b"PK broken")["theirs"])
        self.assertNotIn("more", self.entry("a.bin", None, None, b"\0\1")["theirs"])
        self.assertIsNone(self.entry("a.png", None, None, b"no picture")["theirs"]["picture"])

    def test_deleted(self):
        entry = self.entry("a.txt", b"new", b"old", None)
        self.assertEqual((entry["theirsGone"], entry["ours"]["more"]), (True, ["new"]))


if __name__ == "__main__":
    unittest.main()
