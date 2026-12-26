# Finds out which files a person is dragging on a screen right now.
import os
import select
import time
from urllib.parse import unquote, urlsplit

from Xlib import X, display

HOME = "/home/pc"


def chosen(text):
    items = []
    for line in text.splitlines():
        address = urlsplit(line.strip())
        path = os.path.normpath(unquote(address.path))
        if address.scheme == "file" and path.startswith(HOME + "/") and not path.endswith(".desktop") and os.path.exists(path):
            items.append({"path": os.path.relpath(path, HOME), "name": os.path.basename(path), "folder": os.path.isdir(path)})
    return items[:50]


def dragged(name, limit=1.0):
    x = display.Display(name)
    try:
        drag, uris, place = (x.intern_atom(atom) for atom in ("XdndSelection", "text/uri-list", "CLOUDPC_CARRY"))
        if x.get_selection_owner(drag) == X.NONE:
            return []
        window = x.screen().root.create_window(0, 0, 1, 1, 0, X.CopyFromParent)
        window.convert_selection(drag, uris, place, X.CurrentTime)
        x.flush()
        end = time.monotonic() + limit
        while time.monotonic() < end:
            if not x.pending_events() and not select.select([x.fileno()], [], [], 0.05)[0]:
                continue
            event = x.next_event()
            if event.type == X.SelectionNotify:
                found = event.property != X.NONE and window.get_full_property(place, X.AnyPropertyType)
                value = found.value if found else b""
                return chosen(value.decode(errors="replace") if isinstance(value, bytes) else bytes(value).decode(errors="replace"))
        return []
    finally:
        x.close()
