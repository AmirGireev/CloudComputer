# Tests that a new recording can start next to running ones without freezing the display and that a stopped one leaves nothing behind.
import subprocess
import sys
import textwrap
import unittest

SCRIPT = textwrap.dedent("""
    import asyncio, gc, os, subprocess, sys, time, weakref
    sys.path.insert(0, "/opt/cloudpc/agent")
    server = subprocess.Popen(["Xtigervnc", ":77", "-geometry", "1280x800", "-depth", "24", "-SecurityTypes", "None", "-rfbport", "-1", "-rfbunixpath", "/tmp/test-streams"], stderr=subprocess.DEVNULL)
    time.sleep(2)
    from screen import Screen
    seat = Screen.__new__(Screen)
    seat.display, seat.parts, seat.streams = ":77", {0: (480, 800), 2: (400, 800), 3: (400, 800)}, {}
    seen = []
    seat._packet = lambda kind, data, key, part=0: seen.append(kind)
    for _ in range(60):
        seat.stream(["h264"], 0)
        seat.stream(["h264", "jpeg"], 2)
        seat.stream(["h264"], 3)
        time.sleep(0.03)
        seat.stream(["h264", "jpeg"], 0)
        seat.stream(["h264"], 2)
        seat.stream([], 3)
        time.sleep(0.03)
    seat.parts = {part: (320, 800) for part in range(4)}
    for turn in range(60):
        for part in range(4):
            seat.stream(["h264"], part)
            time.sleep(turn % 12 / 1000)
        for part in range(4):
            seat.stream([], part)
    seat.stream(["h264"], 0)
    old = weakref.ref(seat.streams[0, "h264"])
    seat.stream([], 0)
    gc.collect()
    assert old() is None, "a stopped recording stays in memory"
    seat.stream(["h264"], 0)
    seat.stream(["h264"], 2)
    del seat.parts[2]
    seat.stream(["h264"], 2)
    assert not [key for key in seat.streams if key[0]], "a closed screen is still recorded"
    seen.clear()
    seat.keyframe(0)
    time.sleep(1)
    server.kill()
    print("pictures" if seen else "nothing", flush=True)
    os._exit(0)
""")


class StreamsTest(unittest.TestCase):
    def test_never_freezes(self):
        done = subprocess.run([sys.executable, "-c", SCRIPT], capture_output=True, text=True, timeout=40)
        self.assertEqual(done.stdout.strip(), "pictures", done.stderr[-2000:])


if __name__ == "__main__":
    unittest.main()
