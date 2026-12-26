# Checks pinning, the place of the dock and that nothing dangerous is left in the shortcuts.
import os
import sys
import tempfile
import unittest
import xml.dom.minidom
from unittest.mock import patch

sys.path.insert(0, "/opt/cloudpc/agent")
import bars
import docks
import looks


class DocksTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        os.makedirs(f"{folder.name}/panel")
        self.docks = [f"{folder.name}/panel/docklike-{number}.rc" for number in (3, 13)]
        for path in self.docks:
            with open(path, "w") as out:
                out.write("[user]\npinned=google-chrome;thunar;\niconSize=36\n")
        for target, name, value in ((docks, "CONFIG", folder.name), (docks, "OWN", self.docks[0]), (looks, "CHOSEN", f"{folder.name}/dock")):
            change = patch.object(target, name, value)
            change.start()
            self.addCleanup(change.stop)

    def pins(self):
        return [looks.values_of(path)["pinned"] for path in self.docks]

    def test_pinning_goes_on_and_off_on_every_screen(self):
        docks.pin("org.gimp.GIMP")
        self.assertEqual(self.pins(), ["google-chrome;thunar;org.gimp.GIMP;"] * 2)
        docks.pin("thunar")
        self.assertEqual(self.pins(), ["google-chrome;org.gimp.GIMP;"] * 2)
        docks.pin("a;b\nc=d")
        self.assertEqual(self.pins(), ["google-chrome;org.gimp.GIMP;"] * 2)

    def test_side_and_size_are_kept_and_nonsense_is_ignored(self):
        self.assertEqual(looks.chosen(), {"side": "bottom", "size": "medium"})
        docks.choose("side", "left")
        docks.choose("size", "large")
        docks.choose("side", "middle")
        docks.choose("color", "red")
        self.assertEqual(looks.chosen(), {"side": "left", "size": "large"})
        self.assertEqual((looks.dock_values()["mode"], looks.dock_values()["size"]), (("uint", "1"), ("uint", "76")))
        self.assertEqual([looks.values_of(path)["iconSize"] for path in self.docks], ["46", "46"])

    def test_a_dragged_order_reaches_the_other_screens(self):
        looks.write(self.docks[1], looks.with_values(looks.read(self.docks[1]), {"pinned": "thunar;google-chrome;"}))
        docks.follow("13")
        self.assertEqual(self.pins(), ["thunar;google-chrome;"] * 2)
        os.remove(looks.CHOSEN)
        docks.follow("3")
        docks.follow("99")
        self.assertFalse(os.path.exists(looks.CHOSEN))
        self.assertEqual(self.pins(), ["thunar;google-chrome;"] * 2)

    def test_the_usual_order_keeps_what_was_added_or_removed(self):
        text = looks.in_order("[user]\npinned=thunar;own;com.microsoft.VSCode;google-chrome;other;\niconSize=36\n")
        self.assertEqual(text, "[user]\npinned=google-chrome;com.microsoft.VSCode;thunar;own;other;\niconSize=36\n")
        self.assertEqual(looks.in_order("pinned=\nx=1\n"), "pinned=\nx=1\n")

    def test_the_new_pin_is_added_only_once(self):
        text = looks.with_pin("pinned=a;b;\n", "xfce4-screenshooter")
        self.assertEqual(text, "pinned=a;b;xfce4-screenshooter;\n")
        self.assertEqual(looks.with_pin(text, "xfce4-screenshooter"), text)

    def test_shortcuts_lose_only_the_traps(self):
        text = """<channel name="k" version="1.0">
  <property name="&lt;Alt&gt;Insert" type="string" value="add_workspace_key"/>
  <property name="&lt;Alt&gt;F2" type="string" value="xfce4-appfinder --collapsed">
    <property name="startup-notify" type="bool" value="true"/>
  </property>
  <property name="&lt;Alt&gt;l" type="string" value="xflock4"/>
  <property name="&lt;Alt&gt;F4" type="string" value="close_window_key"/>
  <property name="Print" type="string" value="xfce4-screenshooter"/>
</channel>
"""
        clean = looks.without_traps(text)
        kept = [p.getAttribute("value") for p in xml.dom.minidom.parseString(clean).getElementsByTagName("property")]
        self.assertEqual(kept, ["close_window_key", "xfce4-screenshooter"])
        self.assertEqual(looks.without_traps(clean), clean)

    def test_the_tab_touches_the_dock_or_the_edge(self):
        edges = (0, 0, 1000, 600)
        for side, dock, place, folded in (
            ("bottom", (300, 540, 400, 50), (476, 526), (476, 586)), ("top", (300, 10, 400, 50), (476, 60), (476, 0)),
            ("left", (10, 100, 50, 400), (60, 276), (0, 276)), ("right", (940, 100, 50, 400), (926, 276), (986, 276)),
        ):
            self.assertEqual(bars.tab_place(side, dock), place)
            self.assertEqual(bars.tab_place(side, bars.at_edge(side, dock, edges)), folded)
            self.assertEqual(bars.tab_picture(side, True).size, bars.TAB if side in ("bottom", "top") else bars.TAB[::-1])

    def test_the_round_shape_stays_inside(self):
        for x, y, width, height in bars.round_rows(200, 50, bars.RADIUS, 1, 7):
            self.assertTrue(x >= 1 and y >= 7 and x + width <= 201 and y + height <= 57 and width > 0 and height > 0)


if __name__ == "__main__":
    unittest.main()
