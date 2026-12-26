# Gives every extra screen of a person its own menu bar, dock and wallpaper.
import asyncio
import os
import re

CONFIG = "/home/pc/.config/xfce4"
SAVED = f"{CONFIG}/xfconf/xfce-perchannel-xml/xfce4-panel.xml"
WALLPAPER = "/opt/cloudpc/wallpaper.png"


def forget():
    try:
        with open(SAVED) as source:
            text = source.read()
    except FileNotFoundError:
        return
    clean = re.sub(r'(<property name="panels" type="array">)((?:\s*<value [^>]*>)+)', lambda m: m[1] + re.sub(r'\s*<value [^>]*value="(?![12]")\d+"/>', "", m[2]), text)
    if clean != text:
        with open(SAVED, "w") as out:
            out.write(clean)


def bar(number, monitor):
    yield f"/panels/panel-{number}/output-name", "string", monitor
    yield f"/panels/panel-{number}/position-locked", "bool", "true"


def settings(monitor):
    bars, plugins, output = 2 * monitor + 1, 10 * monitor, f"VNC-{monitor}"
    yield from bar(bars, output)
    yield f"/panels/panel-{bars}/position", "string", "p=6;x=0;y=0"
    yield f"/panels/panel-{bars}/length", "double", "100"
    yield f"/panels/panel-{bars}/size", "uint", "30"
    yield f"/panels/panel-{bars}/icon-size", "uint", "20"
    yield f"/panels/panel-{bars}/plugin-ids", "int", *(str(plugins + n) for n in (2, 4, 6, 7))
    yield from bar(bars + 1, output)
    yield f"/panels/panel-{bars + 1}/position", "string", "p=10;x=0;y=0"
    yield f"/panels/panel-{bars + 1}/length", "double", "1"
    yield f"/panels/panel-{bars + 1}/length-adjust", "bool", "true"
    yield f"/panels/panel-{bars + 1}/size", "uint", "64"
    yield f"/panels/panel-{bars + 1}/icon-size", "uint", "42"
    yield f"/panels/panel-{bars + 1}/plugin-ids", "int", str(plugins + 3)
    for number, name in ((2, "whiskermenu"), (3, "docklike"), (4, "separator"), (6, "clock"), (7, "separator")):
        yield f"/plugins/plugin-{plugins + number}", "string", name
    yield f"/plugins/plugin-{plugins + 4}/expand", "bool", "true"
    yield f"/plugins/plugin-{plugins + 4}/style", "uint", "0"
    yield f"/plugins/plugin-{plugins + 7}/style", "uint", "0"
    yield f"/plugins/plugin-{plugins + 6}/mode", "uint", "2"
    yield f"/plugins/plugin-{plugins + 6}/digital-layout", "uint", "3"
    yield f"/plugins/plugin-{plugins + 6}/digital-time-format", "string", "%a %d. %b  %H:%M"
    yield f"/plugins/plugin-{plugins + 6}/digital-time-font", "string", "Inter Medium 10"


def own_file(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as out:
        out.write(text)
    owner = os.stat("/home/pc")
    os.chown(path, owner.st_uid, owner.st_gid)


def read(*paths):
    for path in paths:
        try:
            with open(path) as source:
                return source.read()
        except FileNotFoundError:
            continue
    return ""


def copy_looks(monitors):
    dock = read(f"{CONFIG}/panel/docklike-3.rc", "/etc/skel/.config/xfce4/panel/docklike-3.rc") or "[user]\n"
    if "onlyDisplayScreen" not in dock:
        dock = dock.rstrip() + "\nonlyDisplayScreen=true\n"
        own_file(f"{CONFIG}/panel/docklike-3.rc", dock)
    menu = read("/etc/skel/.config/xfce4/panel/whiskermenu-2.rc")
    for monitor in range(1, monitors):
        own_file(f"{CONFIG}/panel/docklike-{10 * monitor + 3}.rc", dock)
        if menu:
            own_file(f"{CONFIG}/panel/whiskermenu-{10 * monitor + 2}.rc", menu)


async def arrange(screen, monitors):
    bus = read(f"{screen.env()['XDG_RUNTIME_DIR']}/bus").strip()
    if not bus:
        return
    await asyncio.to_thread(copy_looks, monitors)

    async def run(*command):
        process = await asyncio.create_subprocess_exec(
            *command, env={**screen.env(), "DBUS_SESSION_BUS_ADDRESS": bus}, user=1000, group=1000, extra_groups=[],
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )
        await process.wait()

    def change(channel, path, kind, *values):
        several = ["-a"] if path.endswith(("plugin-ids", "/panels")) else []
        return run("xfconf-query", "-c", channel, "-p", path, "-n", *several, *(part for value in values for part in ("-t", kind, "-s", value)))

    for monitor in range(1, monitors):
        await asyncio.gather(
            *(change("xfce4-panel", *setting) for setting in settings(monitor)),
            change("xfce4-desktop", f"/backdrop/screen0/monitorVNC-{monitor}/workspace0/last-image", "string", WALLPAPER),
            change("xfce4-desktop", f"/backdrop/screen0/monitorVNC-{monitor}/workspace0/image-style", "int", "5"),
        )
    await change("xfce4-panel", "/panels", "int", *(str(number) for number in range(1, 2 * monitors + 1)))
    await run("xfce4-panel", "--restart")
