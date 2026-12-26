# Cuts the dock, the clock and the search into shape, folds them away and keeps right clicks off the dock.
from PIL import Image, ImageDraw
from Xlib import X, Xatom, error
from Xlib.ext import shape as outline

import looks

GAP, RADIUS, MENU_RADIUS, NARROW = 7, 18, 14, 720
TAB = (48, 14)
COLOR, LINES = (36, 27, 47), (233, 223, 238)


def round_rows(width, height, radius, left=0, top=0):
    rows = []
    for y in range(radius):
        cut = round(radius - (radius * radius - (radius - y - 0.5) ** 2) ** 0.5)
        rows += [(left + cut, top + y, width - 2 * cut, 1), (left + cut, top + height - 1 - y, width - 2 * cut, 1)]
    return [*rows, (left, top + radius, width, height - 2 * radius)]


def tab_picture(side, folded):
    """Draws the small tab for a dock at the bottom and turns it for the other sides."""
    big = Image.new("RGB", (TAB[0] * 4, TAB[1] * 4), COLOR)
    middle, up, down = TAB[0] * 2, 5 * 4, 9 * 4
    tip, ends = (up, down) if folded else (down, up)
    ImageDraw.Draw(big).line([(middle - 22, ends), (middle, tip), (middle + 22, ends)], fill=LINES, width=7, joint="curve")
    turn = {"left": Image.Transpose.ROTATE_270, "right": Image.Transpose.ROTATE_90, "top": Image.Transpose.ROTATE_180}.get(side)
    small = big.resize(TAB, Image.Resampling.LANCZOS)
    return small.transpose(turn) if turn is not None else small


def tab_rows(side):
    width, height = TAB
    rows = [(cut, y, width - 2 * cut, 1) for y in range(height) for cut in [max(0, round(8 - (64 - (8 - min(y, 8)) ** 2) ** 0.5))]]
    if side == "top":
        return [(x, height - 1 - y, wide, 1) for x, y, wide, _ in rows]
    if side == "right":
        return [(y, x, 1, wide) for x, y, wide, _ in rows]
    if side == "left":
        return [(height - 1 - y, x, 1, wide) for x, y, wide, _ in rows]
    return rows


def at_edge(side, dock, edges):
    """Presses a folded dock flat against the edge of the screen."""
    (x, y, width, height), (left, top, right, bottom) = dock, edges
    return {"bottom": (x, bottom, width, 0), "top": (x, top, width, 0), "left": (left, y, 0, height), "right": (right, y, 0, height)}[side]


def tab_place(side, dock):
    """Puts the tab on the inner edge of the dock."""
    x, y, width, height = dock
    middle = (x + width // 2 - TAB[0] // 2, y + height // 2 - TAB[0] // 2)
    return {
        "bottom": (middle[0], y - TAB[1]), "top": (middle[0], y + height),
        "left": (x + width, middle[1]), "right": (x - TAB[1], middle[1]),
    }[side]


class Bars:
    def __init__(self, screen):
        self.screen, self.x, self.root = screen, screen.watch, screen.root
        self.hand = looks.hand(screen.display)
        self.known, self.docks, self.tabs, self.folded, self.muted, self.last = {}, {}, {}, set(), False, 0

    def _window(self, number):
        return self.x.create_resource_object("window", number)

    def _atom(self, name):
        return self.x.intern_atom(name)

    def find(self, current):
        self.known = {number: size for number, size in self.known.items() if number in current}
        for number in [number for number in self.docks if number not in current]:
            del self.docks[number]
        for number in current - self.known.keys():
            window = self._window(number)
            try:
                name = window.get_wm_class() or ("", "")
            except error.XError:
                continue
            if name[1] in ("Xfce4-panel", "Wrapper-2.0"):
                window.change_attributes(event_mask=X.StructureNotifyMask)
                self.again(number)
                self.screen.loop.call_later(0.8, self.again, number, True)
        self._sweep()

    def again(self, number, known=False):
        if known and number not in self.known:
            return
        self.known[number] = None
        self.cut(number)

    def moved(self, number):
        """The panel moves in several steps and writes its own space in between, so the last word comes a bit later."""
        self.cut(number)
        self.screen.loop.call_later(0.6, self.again, number, True)

    def all_again(self):
        for number in list(self.known):
            self.again(number)

    def cut(self, number):
        try:
            self._cut(number)
        except (error.XError, AttributeError, StopIteration):
            pass

    def _cut(self, number):
        window = self._window(number)
        size, place = window.get_geometry(), self.root.translate_coords(window, 0, 0)
        kind = window.get_full_property(self._atom("_NET_WM_WINDOW_TYPE"), Xatom.ATOM)
        dock, parts, side = bool(kind) and self._atom("_NET_WM_WINDOW_TYPE_DOCK") in kind.value, self.screen.parts, looks.chosen()["side"]
        state = (size.width, size.height, place.x, place.y, side, tuple(parts.items()), tuple(sorted(self.folded)), self.screen.phone)
        if self.known.get(number) == state:
            return
        self.known[number] = state
        if not dock:
            rows = [(0, 0, size.width, size.height)] if min(size.width, size.height) < 2 * MENU_RADIUS else round_rows(size.width, size.height, MENU_RADIUS)
            return self._shape(window, rows)
        part = next(part for part in reversed(parts) if place.x >= self.screen.left(part))
        left, (width, height) = self.screen.left(part), parts[part]
        edges = (left, 0, left + width, height)
        clock = place.x + size.width >= edges[2] - 1 and place.y + size.height >= height - 1 and size.height < 100 and size.width < width
        upright = side in ("left", "right") and not clock
        # The panel draws a thin line at both ends, so one pixel is cut off there.
        box = (GAP, 1, size.width - 2 * GAP, size.height - 2) if upright else (1, GAP, size.width - (GAP + 1 if clock else 2), size.height - 2 * GAP)
        self.docks[number] = (clock, part, (place.x + box[0], place.y + box[1], *box[2:]))
        shown = part not in self.folded and not (clock and width < NARROW)
        fits = min(box[2:]) >= 2 * RADIUS
        self._shape(window, (round_rows(box[2], box[3], RADIUS, box[0], box[1]) if fits else [box]) if shown else [])
        self._reserve(window, side, edges, min(size.width, size.height), shown and not clock and (self.screen.phone or side != "bottom"))
        if not clock:
            self._put_tab(number, part, side, edges)
        self._sweep()

    def _shape(self, window, rows):
        window.shape_rectangles(outline.SO.Set, outline.SK.Bounding, 0, 0, 0, rows)
        self.x.flush()

    def _reserve(self, window, side, edges, deep, wanted):
        """Windows go below a dock at the bottom. On a phone and on the other sides it would hide too much of them."""
        name = self._atom("_NET_WM_STRUT_PARTIAL")
        space = {"left": 0, "right": 1, "top": 2, "bottom": 3}[side]
        first, last = (edges[1], edges[3]) if side in ("left", "right") else (edges[0], edges[2])
        whole, values = self.root.get_geometry(), [0] * 12
        # Space at the seam between two monitors would also be taken from the other monitor.
        seam = side == "left" and edges[0] > 0 or side == "right" and edges[2] < whole.width
        if side == "bottom":
            deep += whole.height - edges[3]
        if wanted and not seam:
            values[space], values[4 + 2 * space], values[5 + 2 * space] = deep, first, last - 1
        window.change_property(name, Xatom.CARDINAL, 32, values)

    def _put_tab(self, dock, part, side, edges):
        folded, box = part in self.folded, self.docks[dock][2]
        if folded:
            box = at_edge(side, box, edges)
        size = TAB if side in ("bottom", "top") else TAB[::-1]
        tab = self.tabs.get(dock)
        if not tab:
            screen = self.x.screen()
            window = self.root.create_window(0, 0, *size, 0, screen.root_depth, event_mask=X.ButtonPressMask, **({"cursor": self.hand} if self.hand else {}))
            window.set_wm_class("cloudpc-tab", "Cloudpc-tab")
            window.set_wm_name("Fold the dock")
            window.change_property(self._atom("_NET_WM_WINDOW_TYPE"), Xatom.ATOM, 32, [self._atom("_NET_WM_WINDOW_TYPE_DOCK")])
            window.change_property(self._atom("_NET_WM_STATE"), Xatom.ATOM, 32, [self._atom("_NET_WM_STATE_SKIP_TASKBAR"), self._atom("_NET_WM_STATE_SKIP_PAGER")])
            window.set_wm_hints(flags=1, input=0)
            tab = self.tabs[dock] = {"window": window, "look": None}
        window, (x, y) = tab["window"], tab_place(side, box)
        window.set_wm_normal_hints(flags=1 | 4, min_width=0, min_height=0)
        window.configure(x=x, y=y, width=size[0], height=size[1])
        if tab["look"] != (side, folded):
            tab["look"] = (side, folded)
            paper, pen = window.create_pixmap(*size, self.x.screen().root_depth), window.create_gc()
            paper.put_pil_image(pen, 0, 0, tab_picture(side, folded))
            window.change_attributes(background_pixmap=paper)
            pen.free()
            paper.free()
            self._shape(window, tab_rows(side))
            window.map()
            window.clear_area()
        self.x.flush()

    def _sweep(self):
        for dock in [dock for dock in self.tabs if dock not in self.docks or self.docks[dock][0]]:
            self.tabs.pop(dock)["window"].destroy()
        self.x.flush()

    def pressed(self, number):
        """A click on the tab folds the dock and the clock of that monitor away or brings them back."""
        dock = next((dock for dock, tab in self.tabs.items() if tab["window"].id == number), None)
        if dock in self.docks:
            self.folded ^= {self.docks[dock][1]}
            self.all_again()

    def allowed(self, x, y, buttons):
        """Takes the right mouse button away over the dock, but not over the clock or a window that covers the dock."""
        right = buttons & 4
        if right and not self.last & 4:
            self.muted = self._on_dock(x, y)
        self.last = buttons
        return buttons & ~4 if self.muted and right else buttons

    def _on_dock(self, x, y):
        hit = [number for number, (clock, part, (left, top, width, height)) in self.docks.items() if not clock and part not in self.folded and left <= x < left + width and top <= y < top + height]
        try:
            top = hit and self.root.translate_coords(self.root, x, y).child
            return bool(top) and (top.id in hit or any(child.id in hit for child in top.query_tree().children))
        except (error.XError, AttributeError):
            return False

    def show_hands(self):
        # The pointer turns into a hand over the dock, its plugins are windows inside of it.
        def buttons(window):
            for child in window.query_tree().children:
                if (child.get_wm_class() or ("", ""))[1] == "Wrapper-2.0":
                    child.change_attributes(cursor=self.hand)
                buttons(child)

        for number in self.known if self.hand else ():
            try:
                buttons(self._window(number))
            except (error.XError, AttributeError):
                continue
        self.x.flush()

    def search_at(self, part):
        """Finds the middle of the search button and unfolds the dock for it."""
        if part in self.folded:
            self.folded.discard(part)
            self.all_again()
        for clock, where, (x, y, width, height) in self.docks.values():
            if where == part and not clock:
                return (x + width // 2, y + 13 + width // 3) if height > width else (x + 13 + height // 3, y + height // 2)
        return None
