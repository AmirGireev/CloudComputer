# Tests that a new recording can start next to running ones without freezing the display.
import subprocess
import sys
import textwrap
import unittest

SCRIPT = textwrap.dedent("""
    import asyncio, os, subprocess, sys, time
    sys.path.insert(0, "/opt/cloudpc/agent")
    server = subprocess.Popen(["Xtigervnc", ":77", "-geometry", "1280x800", "-depth", "24", "-SecurityTypes", "None", "-rfbport", "-1", "-rfbunixpath", "/tmp/test-streams"], stderr=subprocess.DEVNULL)
    time.sleep(2)
    from screen import Screen
    seat = Screen.__new__(Screen)
    seat.display, seat.width, seat.height, seat.second, seat.streams = ":77", 800, 800, (480, 800), {}
    seen = []
    seat._packet = lambda kind, data, key, second=False: seen.append(kind)
    for _ in range(60):
        seat._watch(["h264"], False)
        seat._watch(["h264", "jpeg"], True)
        time.sleep(0.03)
        seat._watch(["h264", "jpeg"], False)
        seat._watch(["h264"], True)
        time.sleep(0.03)
    seat.second = None
    seat._watch(["h264"], True)
    assert not [key for key in seat.streams if key[0]], "a closed second screen is still recorded"
    seen.clear()
    seat.keyframe()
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
