# Turns one virtual screen into a video stream and its sound into an audio stream.
import ctypes
import os
import threading

import gi

gi.require_version("Gst", "1.0")
gi.require_version("GstVideo", "1.0")
from gi.repository import Gst, GstVideo

import wire

Gst.init(None)


@ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)
def survive(*_):
    print("a picture could not be taken", flush=True)
    return 0


ctypes.CDLL("libX11.so.6").XSetErrorHandler(survive)
FPS = 60
CARD = "nvh264enc preset=p3 tune=ultra-low-latency zerolatency=true rc-mode=vbr const-quality=23 max-bitrate={bitrate} gop-size=-1 bframes=0 repeat-sequence-header=true ! video/x-h264,profile=constrained-baseline,stream-format=byte-stream,alignment=au"
PIXELS = ctypes.CDLL("libgstreamer-1.0.so.0")
for call in (PIXELS.gst_buffer_memcmp, PIXELS.gst_buffer_extract):
    call.argtypes = (ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t)
ENCODERS = {
    "h264": (
        "videoconvert n-threads=2 ! video/x-raw,format=I420,colorimetry=bt709"
        " ! x264enc tune=zerolatency speed-preset=superfast pass=qual quantizer=21 bitrate={bitrate}"
        " vbv-buf-capacity=500 key-int-max=3600 bframes=0 threads=3"
        " ! video/x-h264,profile=constrained-baseline,stream-format=byte-stream,alignment=au"
    ),
    "jpeg": "videorate drop-only=true ! video/x-raw,framerate=15/1 ! videoconvert ! video/x-raw,format=I420,colorimetry=1:4:0:0 ! jpegenc quality=72",
}


def cores():
    try:
        with open("/sys/fs/cgroup/cpu.max") as source:
            quota, period = source.read().split()
        return int(quota) / int(period)
    except (OSError, ValueError):
        return os.cpu_count() or 2


class Pace:
    """Keeps 60 pictures a second as long as the processor can carry them and halves them for everybody after that."""

    def __init__(self):
        self.streams, self.card, self.half, self.lock = set(), False, False, threading.Lock()

    def change(self, stream, on):
        with self.lock:
            (self.streams.add if on else self.streams.discard)(stream)
            weight = sum((0.5 if stream.card else 1.2) * stream.pixels / 2_073_600 for stream in self.streams)
            self.half = weight > cores() * 0.3


pace = Pace()


class Pipeline:
    def __init__(self, description, on_packet):
        self.on_packet = on_packet
        self.pipeline = Gst.parse_launch(description)
        self.gate = self.pipeline.get_by_name("gate")
        self.gate.get_static_pad("src").add_probe(Gst.PadProbeType.BUFFER, self._probe)
        self.out = self.pipeline.get_by_name("out")
        self.out.connect("new-sample", self._sample)

    def start(self):
        self.pipeline.set_state(Gst.State.PLAYING)

    def pause(self):
        self.pipeline.set_state(Gst.State.PAUSED)

    def stop(self):
        self.pipeline.set_state(Gst.State.NULL)

    def _probe(self, _pad, info):
        return Gst.PadProbeReturn.OK if self.wanted(info.get_buffer()) else Gst.PadProbeReturn.DROP

    def _sample(self, sink):
        buffer = sink.emit("pull-sample").get_buffer()
        key = not buffer.has_flags(Gst.BufferFlags.DELTA_UNIT)
        self.on_packet(buffer.extract_dup(0, buffer.get_size()), key)
        return Gst.FlowReturn.OK


class VideoStream(Pipeline):
    def __init__(self, display, codec, on_packet, region, on_broken=None, bitrate=8000):
        left, top, width, height = region
        self.last, self.repeat, self.turn = None, 3, 0
        self.card, self.pixels, self.on_broken = codec == "h264" and pace.card, width * height, on_broken
        encoder = CARD if self.card else ENCODERS[codec]
        super().__init__(
            f"ximagesrc display-name={display} use-damage=false show-pointer=false startx={left} starty={top} endx={left + width - 1} endy={top + height - 1} ! video/x-raw,framerate={FPS}/1"
            f" ! identity name=gate ! queue max-size-buffers=1 max-size-bytes=0 max-size-time=0 leaky=downstream"
            f" ! {encoder.format(bitrate=bitrate)} ! appsink name=out sync=false emit-signals=true max-buffers=8",
            on_packet,
        )
        bus = self.pipeline.get_bus()
        bus.enable_sync_message_emission()
        bus.connect("sync-message::error", self._error)

    def _error(self, _bus, message):
        print("the picture stopped:", message.parse_error()[0].message, flush=True)
        if self.card and self.on_broken:
            pace.card = False
            self.on_broken()

    def start(self):
        pace.change(self, True)
        super().start()

    def stop(self):
        pace.change(self, False)
        super().stop()

    def wanted(self, buffer):
        self.turn += 1
        if pace.half and self.turn % 2:
            return False
        # Works on the pixels directly, so other screens do not have to wait for the comparison.
        size, pixels = buffer.get_size(), hash(buffer)
        if self.last is None or len(self.last) != size:
            self.last = ctypes.create_string_buffer(size)
        if PIXELS.gst_buffer_memcmp(pixels, 0, self.last, size):
            PIXELS.gst_buffer_extract(pixels, 0, self.last, size)
            self.repeat = 3
        elif self.repeat <= 0:
            return False
        else:
            self.repeat -= 1
        return True

    def keyframe(self):
        self.repeat = 3
        event = GstVideo.video_event_new_upstream_force_key_unit(Gst.CLOCK_TIME_NONE, True, 0)
        self.out.get_static_pad("sink").push_event(event)


class AudioStream(Pipeline):
    def __init__(self, server, device, on_packet):
        self.quiet = 0
        super().__init__(
            f"pulsesrc server={server} device={device} buffer-time=60000 latency-time=20000"
            " ! audio/x-raw,format=S16LE,rate=48000,channels=2 ! identity name=gate ! queue leaky=downstream"
            " ! opusenc bitrate=96000 frame-size=20 audio-type=restricted-lowdelay ! appsink name=out sync=false emit-signals=true max-buffers=16",
            on_packet,
        )

    def wanted(self, buffer):
        sound = buffer.extract_dup(0, buffer.get_size())
        self.quiet = 0 if sound.count(0) != len(sound) else self.quiet + 1
        return self.quiet < 25


KINDS = {"h264": wire.H264, "jpeg": wire.JPEG}
