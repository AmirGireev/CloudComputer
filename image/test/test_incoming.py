# Checks that packed files land in the home folder completely or not at all.
import asyncio
import io
import os
import sys
import tarfile
import unittest

sys.path.insert(0, "/opt/cloudpc/agent")
import incoming

DESK = f"{incoming.HOME}/Desktop"


def packed(names, complete=True):
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w", format=tarfile.GNU_FORMAT) as tar:
        for name in [f"files/{name}" for name in names] + ["complete"] * complete:
            info = tarfile.TarInfo(name)
            info.size = 3
            tar.addfile(info, io.BytesIO(b"new"))
    return out.getvalue()


class IncomingTest(unittest.IsolatedAsyncioTestCase):
    async def send(self, data, folder="Desktop"):
        reader = asyncio.StreamReader()
        reader.feed_data(data)
        reader.feed_eof()
        await incoming.unpack(reader, folder)

    def nothing_left(self):
        self.assertEqual([name for name in os.listdir(f"{incoming.HOME}/.cache") if name.startswith("incoming")], [])

    async def test_files_and_folders_arrive_and_merge(self):
        await self.send(packed(["a.txt", "box/one.txt", f"box/{'long ' * 40}.txt"]))
        with open(f"{DESK}/a.txt", "w") as out:
            out.write("old")
        await self.send(packed(["a.txt", "box/two.txt"]))
        with open(f"{DESK}/a.txt") as source:
            self.assertEqual(source.read(), "new")
        self.assertEqual(len(os.listdir(f"{DESK}/box")), 3)
        self.assertEqual(os.stat(f"{DESK}/box/two.txt").st_uid, incoming.UID)
        self.nothing_left()

    async def test_a_cut_stream_leaves_nothing(self):
        for data in (packed(["cut.txt"], complete=False), packed(["cut.txt"])[:900]):
            with self.assertRaises(ValueError):
                await self.send(data)
        self.assertFalse(os.path.exists(f"{DESK}/cut.txt"))
        self.nothing_left()

    async def test_other_places_are_refused(self):
        with self.assertRaises(ValueError):
            await self.send(packed(["x"]), "../../etc")


if __name__ == "__main__":
    unittest.main()
