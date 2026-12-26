# Unpacks files that arrive as one stream into a folder of the person's home, all of them or none.
import asyncio

import files
from screen import HOME, UID

PLACE = """for from; do
  to="$0/${from##*/}"
  if [ -e "$to" ] || [ -L "$to" ]; then cp -rlfT -- "$from" "$to"; else mv -T -- "$from" "$to"; fi || exit 1
done"""
UNPACK = """set -e
mkdir -p "$1/.cache"
d=$(mktemp -d "$1/.cache/incoming-XXXXXX")
trap 'rm -rf "$d"' EXIT
tar -xm -C "$d"
[ -e "$d/complete" ] || { echo "The upload was interrupted." >&2; exit 4; }
mkdir -p -- "$2"
find "$d/files" -mindepth 1 -maxdepth 1 -exec sh -c "$3" "$2" {} +"""


async def unpack(reader, folder):
    process = await asyncio.create_subprocess_exec(
        "sh", "-c", UNPACK, "sh", HOME, files.inside_home(folder), PLACE,
        stdin=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, user=UID, group=UID, env={"PATH": "/usr/bin:/bin", "HOME": HOME, "LANG": "C.UTF-8"},
    )
    problem = asyncio.create_task(process.stderr.read())
    try:
        while part := await reader.read(1 << 20):
            process.stdin.write(part)
            await process.stdin.drain()
    except ConnectionError:
        pass
    process.stdin.close()
    if await process.wait():
        raise ValueError((await problem).decode(errors="replace").strip()[-300:] or "The files could not be unpacked.")
