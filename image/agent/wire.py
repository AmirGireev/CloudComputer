# Packs and unpacks the messages that travel between the shared PC and the host.
import json
import struct

JSON, H264, JPEG, AUDIO = 0, 1, 2, 3
HEAD = struct.Struct(">IBB")
LIMIT = 32 * 1024 * 1024


def pack(kind, screen, payload):
    return HEAD.pack(len(payload), kind, screen) + payload


def pack_json(message):
    return pack(JSON, 0, json.dumps(message).encode())


async def read(reader):
    size, _, _ = HEAD.unpack(await reader.readexactly(HEAD.size))
    if size > LIMIT:
        raise ValueError("message too large")
    return json.loads(await reader.readexactly(size))
