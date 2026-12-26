# Keeps the dock and the clock of every screen where they belong and pins programs to the dock.
import asyncio
import glob
import os
import re
import subprocess
import sys

import looks

CONFIG = "/home/pc/.config/xfce4"
SAVED = f"{CONFIG}/xfconf/xfce-perchannel-xml/xfce4-panel.xml"
OWN = f"{CONFIG}/panel/docklike-3.rc"


def forget():
    text = looks.read(SAVED)
    clean = re.sub(r'(<property name="panels" type="array">)((?:\s*<value [^>]*>)+)', lambda m: m[1] + re.sub(r'\s*<value [^>]*value="(?![12]")\d+"/>', "", m[2]), text)
    if clean != text:
        with open(SAVED, "w") as out:
            out.write(clean)


def settings(monitor):
    corner, dock, plugins = 2 * monitor + 1, 2 * monitor + 2, 10 * monitor
    for number, values in ((corner, looks.CORNER), (dock, looks.dock_values())):
        yield f"/panels/panel-{number}/output-name", "string", f"VNC-{monitor}"
        for name, (kind, value) in values.items():
            yield f"/panels/panel-{number}/{name}", kind, value
    yield f"/panels/panel-{corner}/plugin-ids", "int", str(plugins + 6)
    yield f"/panels/panel-{dock}/plugin-ids", "int", *(str(plugins + n) for n in (2, 3))
    for number, name in ((2, "whiskermenu"), (3, "docklike"), (6, "clock")):
        yield f"/plugins/plugin-{plugins + number}", "string", name
    for name, (kind, value) in looks.CLOCK.items():
        yield f"/plugins/plugin-{plugins + 6}/{name}", kind, value


def command(path, kind, *values):
    several = ["-a"] if path.endswith(("plugin-ids", "/panels")) else []
    return ["xfconf-query", "-c", "xfce4-panel", "-p", path, "-n", *several, *(part for value in values for part in ("-t", kind, "-s", value))]


def copy_looks(monitors):
    dock, menu = looks.read(OWN), looks.read("/etc/skel/.config/xfce4/panel/whiskermenu-2.rc")
    for monitor in range(1, monitors):
        looks.write(f"{CONFIG}/panel/docklike-{10 * monitor + 3}.rc", dock, True)
        if menu:
            looks.write(f"{CONFIG}/panel/whiskermenu-{10 * monitor + 2}.rc", menu, True)


def helper(screen):
    bus = looks.read(f"{screen.env()['XDG_RUNTIME_DIR']}/bus").strip()

    async def run(*command):
        process = await asyncio.create_subprocess_exec(
            *command, env={**screen.env(), "DBUS_SESSION_BUS_ADDRESS": bus}, user=1000, group=1000, extra_groups=[],
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )
        return (await process.communicate())[0].decode(errors="replace").strip()

    return run if bus else None


async def arrange(screen, monitors):
    run = helper(screen)
    if not run:
        return
    await asyncio.to_thread(copy_looks, monitors)
    for monitor in range(1, monitors):
        await asyncio.gather(*(run(*command(*setting)) for setting in settings(monitor)))
    await run(*command("/panels", "int", *(str(number) for number in range(1, 2 * monitors + 1))))
    await run("xfce4-panel", "--restart")


def change_all(values):
    for path in glob.glob(f"{CONFIG}/panel/docklike-*.rc"):
        looks.write(path, looks.with_values(looks.read(path), values))


def pin(name):
    if not re.fullmatch(r"[\w.+-]+", name):
        return
    pins = [one for one in looks.values_of(OWN).get("pinned", "").split(";") if one]
    pins = [one for one in pins if one != name] if name in pins else [*pins, name]
    change_all({"pinned": "".join(f"{one};" for one in pins)})
    looks.write(looks.CHOSEN, looks.read(looks.CHOSEN))


def follow(number):
    """Takes over what was removed or dragged on the dock of one screen to the docks of the others."""
    pins, changed = looks.values_of(f"{CONFIG}/panel/docklike-{int(number)}.rc").get("pinned"), False
    for path in glob.glob(f"{CONFIG}/panel/docklike-*.rc"):
        text = looks.read(path)
        if pins is not None and looks.values_of(path).get("pinned") != pins:
            looks.write(path, looks.with_values(text, {"pinned": pins}))
            changed = True
    if changed:
        looks.write(looks.CHOSEN, looks.read(looks.CHOSEN))


def choose(name, value):
    chosen = {**looks.chosen(), name: value}
    if value not in {"side": looks.SIDES, "size": looks.SIZES}.get(name, ()):
        return
    text = "".join(f"{key}={chosen[key]}\n" for key in ("side", "size"))
    change_all({"iconSize": looks.SIZES[chosen["size"]][1]})
    looks.write(looks.CHOSEN, text)
    for bus in glob.glob("/run/cloudpc/[0-9]*/bus"):
        env = {**os.environ, "DBUS_SESSION_BUS_ADDRESS": looks.read(bus).strip()}
        ask = lambda *command: subprocess.run(command, env=env, capture_output=True, text=True).stdout
        docks = [int(number) for number in re.findall(r"^\d+$", ask("xfconf-query", "-c", "xfce4-panel", "-p", "/panels"), re.M) if int(number) % 2 == 0]
        for dock in docks:
            for key, (kind, wanted) in looks.dock_values().items():
                ask(*command(f"/panels/panel-{dock}/{key}", kind, wanted))


if __name__ == "__main__":
    {"pin": pin, "set": choose, "follow": follow}[sys.argv[1]](*sys.argv[2:])
