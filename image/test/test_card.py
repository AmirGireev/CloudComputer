# Tests sharing the picture rate fairly, working without a graphics card and putting new programs on the desktop.
import os
import sys
import tempfile
import types
import unittest
from unittest import mock

sys.path.insert(0, "/opt/cloudpc/agent")
import card
import looks
import media


class CardTest(unittest.TestCase):
    def test_many_large_pictures_run_at_half_the_rate(self):
        stream = lambda by_card=False: type("Stream", (), {"card": by_card, "pixels": 1920 * 1080})()
        with mock.patch.object(media, "cores", lambda: 9):
            pace, first, second, third = media.Pace(), stream(), stream(), stream()
            pace.change(first, True)
            pace.change(second, True)
            self.assertFalse(pace.half)
            pace.change(third, True)
            self.assertTrue(pace.half)
            pace.change(third, False)
            self.assertFalse(pace.half)
            for _ in range(2):
                pace.change(stream(True), True)
            self.assertTrue(pace.half)

    def test_everything_goes_on_without_a_card(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(card, "ON", f"{folder}/card"), mock.patch.object(card, "WINDOWS", f"{folder}/none"):
            self.assertEqual(card.use(True, True), {"name": "", "picture": False})
            self.assertEqual(card.state, {"programs": {}, "picture": False})
            self.assertFalse(os.path.exists(card.ON))

    def test_a_card_is_told_to_the_browsers_until_it_is_switched_off(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(card, "ON", f"{folder}/card"), mock.patch.object(card, "found", lambda: {"name": "NVIDIA GeForce", "picture": True}):
            card.use(True, False)
            with open(card.ON) as source:
                self.assertIn("export MESA_D3D12_DEFAULT_ADAPTER_NAME=NVIDIA\n", source.read())
            self.assertFalse(card.state["picture"])
            card.use(False, False)
            self.assertFalse(os.path.exists(card.ON))

    def test_only_wanted_programs_come_to_the_desktop(self):
        entries = {"code.desktop": "[Desktop Entry]\nName=Code\n", "code-url.desktop": "[Desktop Entry]\nNoDisplay=true\n", "vlc.desktop": "[Desktop Entry]\nName=VLC\n"}
        listed = types.SimpleNamespace(stdout="".join(f"/usr/share/applications/{name}\n" for name in entries))
        with mock.patch.object(looks, "launcher", lambda name: name if name in entries else None), mock.patch.object(looks, "read", lambda name: entries.get(name, "")), \
                mock.patch.object(looks.subprocess, "run", lambda *a, **k: listed), mock.patch.object(looks, "pin") as pin:
            looks.pin_programs(["code"])
        self.assertEqual([call.args for call in pin.call_args_list], [("code.desktop",)])


if __name__ == "__main__":
    unittest.main()
