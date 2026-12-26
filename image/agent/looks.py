# Brings the dock, the program search and the desktop of every PC up to date, older PCs included.
import ctypes
import glob
import os
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as tree

HOME = "/home/pc"
LOOK = "/opt/cloudpc/agent/look"
STYLE = "/usr/share/themes/CloudPC/gtk-3.0/gtk.css"
PANEL = "xfce4/xfconf/xfce-perchannel-xml/xfce4-panel.xml"
DONE = f"{HOME}/.config/cloudpc/look"
CHOSEN = f"{HOME}/.config/cloudpc/dock"
PLACED = "/usr/local/share/cloudpc/desktop"
PLACES = ("/usr/local/share/applications", "/usr/share/applications")
DESKTOP = ("google-chrome", "com.microsoft.VSCode", "ai.storyteller.wordcraft", "ai.storyteller.gridcraft", "ai.storyteller.deckcraft")
NEVER = ("ai.storyteller.pdfcraft", "vlc", "xarchiver")
DOCK = {"showWindowCount": "true", "indicatorStyle": "2", "inactiveIndicatorStyle": "2", "forceIconSize": "true", "onlyDisplayScreen": "true"}
MENU = {"button-icon": ("string", f"{LOOK}/search.svg"), "custom-menu-file": ("string", f"{LOOK}/programs.menu"), "default-category": ("int", "2")}
CLOCK = {"mode": ("uint", "2"), "tooltip-format": ("string", ""), "digital-layout": ("uint", "1"), "digital-time-format": ("string", "%H:%M"), "digital-date-format": ("string", "%a %d. %b"), "digital-time-font": ("string", "Inter Medium 14"), "digital-date-font": ("string", "Inter 9")}
FLOATING = {"position-locked": ("bool", "true"), "length": ("double", "1"), "length-adjust": ("bool", "true"), "disable-struts": ("bool", "true"), "autohide-behavior": ("uint", "0")}
CORNER = {**FLOATING, "position": ("string", "p=4;x=0;y=0"), "mode": ("uint", "0"), "size": ("uint", "64"), "icon-size": ("uint", "24")}
SIDES = {"bottom": ("p=10;x=0;y=0", "0"), "left": ("p=7;x=0;y=0", "1"), "right": ("p=3;x=0;y=0", "1"), "top": ("p=9;x=0;y=0", "0")}
SIZES = {"small": ("54", "30"), "medium": ("64", "36"), "large": ("76", "46")}
ORDER = ("google-chrome", "ai.storyteller.wordcraft", "ai.storyteller.gridcraft", "ai.storyteller.deckcraft", "com.microsoft.VSCode", "thunar", "xfce4-terminal", "xfce4-screenshooter")
LAYOUT = "5\n"
SHORTCUTS = "xfce4/xfconf/xfce-perchannel-xml/xfce4-keyboard-shortcuts.xml"
# They only offer what breaks the dock, the size of the screen or hides windows on a desktop that nobody can reach.
HIDDEN = ("panel-preferences", "panel-desktop-handler", "vim", "xfce-display-settings", "xfce-workspaces-settings", "xfce-wmtweaks-settings", "xfce4-settings-editor")
FOLDERS = f'XDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_DOWNLOAD_DIR="$HOME/Downloads"\nXDG_DOCUMENTS_DIR="$HOME/Documents"\nXDG_TEMPLATES_DIR="{LOOK}/templates"\n'
WARM = (
    "/opt/google/chrome/chrome", "/opt/google/chrome/*.pak", "/opt/google/chrome/*.bin", "/opt/google/chrome/*.dat", "/opt/google/chrome/locales/en-US.pak",
    "/usr/bin/wordcraft", "/usr/share/code/code", "/usr/share/code/*.pak", "/usr/share/code/*.dat", "/usr/share/code/*.bin",
)
ENOUGH = 1_500_000


def read(path):
    try:
        with open(path) as source:
            return source.read()
    except FileNotFoundError:
        return ""


def write(path, text, own=False):
    missing, folder = [], os.path.dirname(path)
    while not os.path.isdir(folder):
        missing.append(folder)
        folder = os.path.dirname(folder)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as out:
        out.write(text)
    if own:
        for place in (*missing, path):
            os.chown(place, 1000, 1000)


def with_values(text, values):
    for name, value in values.items():
        text = re.sub(rf"^{name}=.*\n?", "", text, flags=re.M).rstrip("\n") + f"\n{name}={value}\n"
    return re.sub(r"\n{3,}", "\n\n", text)


def values_of(path):
    return dict(line.split("=", 1) for line in read(path).splitlines() if "=" in line)


def chosen():
    found = values_of(CHOSEN)
    side, size = found.get("side"), found.get("size")
    return {"side": side if side in SIDES else "bottom", "size": size if size in SIZES else "medium"}


def dock_values():
    choice = chosen()
    (position, mode), (size, icon) = SIDES[choice["side"]], SIZES[choice["size"]]
    return {**FLOATING, "position": ("string", position), "mode": ("uint", mode), "size": ("uint", size), "icon-size": ("uint", icon)}


def with_pin(text, name):
    return re.sub(r"^pinned=.*", lambda pins: pins[0] if f"{name};" in pins[0] else f"{pins[0].rstrip(';')};{name};", text, flags=re.M)


def in_order(text):
    place = lambda name: ORDER.index(name) if name in ORDER else len(ORDER)
    return re.sub(r"^pinned=(.*)", lambda pins: "pinned=" + "".join(f"{name};" for name in sorted(filter(None, pins[1].split(";")), key=place)), text, flags=re.M)


def without_pins(text):
    return re.sub(r"^pinned=.*", lambda pins: re.sub("|".join(f"{re.escape(name)};" for name in NEVER), "", pins[0]), text, flags=re.M)


def set_property(parent, name, kind, value=None, values=()):
    old = next((p for p in parent if p.get("name") == name), None)
    place = tree.SubElement(parent, "property", name=name) if old is None else old
    place.set("type", kind)
    if value is not None:
        place.set("value", value)
    if values:
        for child in list(place):
            if child.tag == "value":
                place.remove(child)
        for number, one in enumerate(values):
            place.insert(number, tree.Element("value", type="int", value=str(one)))
    return place


def with_dock(text, clock=True):
    top = tree.fromstring(re.sub(r"^\s*<\?xml[^>]*\?>", "", text))
    panels, plugins = set_property(top, "panels", "array", values=[1, 2]), set_property(top, "plugins", "empty")
    corner = set_property(panels, "panel-1", "empty")
    for name, (kind, value) in CORNER.items():
        set_property(corner, name, kind, value)
    set_property(corner, "plugin-ids", "array", values=[5, 6])
    dock = set_property(panels, "panel-2", "empty")
    for name, (kind, value) in dock_values().items():
        set_property(dock, name, kind, value)
    set_property(dock, "plugin-ids", "array", values=[2, 3])
    set_property(plugins, "plugin-5", "string", "systray")
    for name, (kind, value) in MENU.items():
        set_property(set_property(plugins, "plugin-2", "string", "whiskermenu"), name, kind, value)
    for name, (kind, value) in CLOCK.items() if clock else ():
        set_property(set_property(plugins, "plugin-6", "string", "clock"), name, kind, value)
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + tree.tostring(top, encoding="unicode") + "\n"


def without_traps(text):
    keep = lambda line: "workspace_" not in line and not re.search(r'value="(xflock4|xkill|orca|xfdesktop --menu|xfce4-(session-logout|appfinder|popup-applicationsmenu|display-settings)[^"]*)"/>', line)
    text = re.sub(r'<property name="[^"]*" type="string" value="xfce4-appfinder[^"]*">.*?</property>\s*', "", text, flags=re.S)
    return "".join(line for line in text.splitlines(True) if keep(line))


def close_traps():
    for name in HIDDEN:
        write(f"{PLACES[0]}/{name}.desktop", "[Desktop Entry]\nType=Application\nName=Hidden\nHidden=true\n")
    for path, own in ((f"/etc/xdg/{SHORTCUTS}", False), (f"{HOME}/.config/{SHORTCUTS}", True)):
        if (text := read(path)) and text != (clean := without_traps(text)):
            write(path, clean, own)
    desktop = "/etc/xdg/xfce4/xfconf/xfce-perchannel-xml/xfce4-desktop.xml"
    if (text := read(desktop)) and "windowlist-menu" not in text:
        write(desktop, text.replace("</channel>", '  <property name="windowlist-menu" type="empty">\n    <property name="show" type="bool" value="false"/>\n  </property>\n</channel>'))


def prepare():
    close_traps()
    style = read(STYLE)
    if style and "dock.css" not in style:
        write(STYLE, re.sub(r"(@import [^;]*;\n)", rf'\1@import url("file://{LOOK}/dock.css");\n', style, count=1))
    for root, own in (("/etc/skel/.config", False), (f"{HOME}/.config", True)):
        panel = f"/etc/xdg/{PANEL}" if not own else f"{root}/{PANEL}"
        dock, menu = f"{root}/xfce4/panel/docklike-3.rc", f"{root}/xfce4/panel/whiskermenu-2.rc"
        if own and (done := read(DONE)) in ("4\n", LAYOUT):
            if text := read(panel):
                write(panel, with_dock(text, clock=False), own)
            if done != LAYOUT and (text := read(dock)):
                write(dock, in_order(text), own)
            continue
        text = read(dock) or read("/etc/skel/.config/xfce4/panel/docklike-3.rc") or "[user]\n"
        write(dock, in_order(with_pin(without_pins(with_values(text, {**DOCK, "iconSize": SIZES[chosen()["size"]][1]})), "xfce4-screenshooter")), own)
        if os.path.exists(menu):
            write(menu, with_values(read(menu), {name: value for name, (_, value) in MENU.items()}), own)
        if text := read(panel):
            write(panel, with_dock(text), own)
    if not os.path.exists(folders := f"{HOME}/.config/user-dirs.dirs"):
        write(folders, FOLDERS, True)
    if read(DONE) != LAYOUT:
        drop_shortcuts()
    if not os.path.exists(CHOSEN):
        write(CHOSEN, "side=bottom\nsize=medium\n", True)
    write(DONE, LAYOUT, True)


def launcher(name):
    return next((path for place in PLACES if os.path.exists(path := f"{place}/{name}")), None)


def place():
    if os.path.exists(PLACED):
        return
    write(PLACED, "Programs were put on the desktop once.\n")
    os.makedirs(f"{HOME}/Desktop", exist_ok=True)
    for name in DESKTOP:
        pin(f"{name}.desktop")


def pin(name):
    source, target = launcher(name), f"{HOME}/Desktop/{name}"
    if not source or os.path.lexists(target):
        return False
    shutil.copyfile(source, target)
    os.chmod(target, 0o755)
    os.chown(target, 1000, 1000)
    return True


def pin_programs(packages):
    """Puts what was just installed on the desktop, one icon for each package."""
    done = False
    for package in packages:
        listed = subprocess.run(["dpkg", "-L", package], capture_output=True, text=True).stdout.splitlines()
        names = [os.path.basename(path) for path in listed if re.fullmatch(r"/usr/share/applications/[^/]+\.desktop", path)]
        names = names or [name for name in (f"{package}.desktop",) if launcher(name)]
        shown = [name for name in names if name[:-8] not in NEVER and not re.search(r"^(NoDisplay|Hidden|Terminal)=true", read(launcher(name) or ""), re.M | re.I)]
        if shown:
            done = pin(min(shown, key=lambda name: (package.split("-")[0] not in name.lower(), len(name)))) or done
    return done


def drop_shortcuts():
    for name in NEVER:
        path = f"{HOME}/Desktop/{name}.desktop"
        if os.path.isfile(path) and read(path) == read(launcher(f"{name}.desktop") or ""):
            os.remove(path)


def trust():
    import hashlib

    from gi.repository import Gio, GLib

    for path in glob.glob(f"{HOME}/Desktop/*.desktop"):
        source = launcher(os.path.basename(path))
        if os.path.islink(path) or not source or (text := read(path)) != read(source):
            continue
        try:
            Gio.File.new_for_path(path).set_attribute_string("metadata::xfce-exe-checksum", hashlib.sha256(text.encode()).hexdigest(), Gio.FileQueryInfoFlags.NONE, None)
        except GLib.Error as problem:
            print(problem.message, file=sys.stderr)


def warm():
    free = re.search(r"MemAvailable:\s+(\d+)", read("/proc/meminfo"))
    if not free or int(free[1]) < ENOUGH:
        return
    os.nice(19)
    libraries = subprocess.run(["ldd", "/opt/google/chrome/chrome"], capture_output=True, text=True).stdout
    files = [path for pattern in WARM for path in sorted(glob.glob(pattern))]
    for path in [*files[:1], *re.findall(r"=> (/\S+)", libraries), *files[1:]]:
        try:
            with open(path, "rb", buffering=0) as source:
                while source.read(1 << 20):
                    pass
        except OSError:
            continue


def hand(name):
    x11, cursors = ctypes.CDLL("libX11.so.6"), ctypes.CDLL("libXcursor.so.1")
    x11.XOpenDisplay.restype = ctypes.c_void_p
    cursors.XcursorLibraryLoadCursor.restype = ctypes.c_ulong
    connection = ctypes.c_void_p(x11.XOpenDisplay(name.encode()))
    if not connection:
        return 0
    cursors.XcursorSetTheme(connection, b"Adwaita")
    cursors.XcursorSetDefaultSize(connection, 24)
    cursor = cursors.XcursorLibraryLoadCursor(connection, b"pointer")
    x11.XSync(connection, 0)
    return cursor


if __name__ == "__main__":
    {"trust": trust, "warm": warm}[sys.argv[1]]()
