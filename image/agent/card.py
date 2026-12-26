# Uses the graphics card of the host computer for programs and for sending the picture, if there is one.
import ctypes
import json
import os
import subprocess
import sys

WINDOWS = "/usr/lib/wsl/lib"
ON = "/run/cloudpc/card"
SURFACELESS, RENDERER, OPENGL = 0x31DD, 0x1F01, 0x30A2
TEST = "videotestsrc num-buffers=4 ! video/x-raw,format=BGRx,width=640,height=360 ! {encoder} ! fakesink"


state = {"programs": {}, "picture": False}


def variables(name=""):
    found = {"LD_LIBRARY_PATH": WINDOWS, "GALLIUM_DRIVER": "d3d12"}
    return {**found, "MESA_D3D12_DEFAULT_ADAPTER_NAME": name} if name else found


def name():
    egl, gl = ctypes.CDLL("libEGL.so.1"), ctypes.CDLL("libGL.so.1")
    egl.eglGetPlatformDisplay.restype = egl.eglCreateContext.restype = ctypes.c_void_p
    gl.glGetString.restype = ctypes.c_char_p
    screen = ctypes.c_void_p(egl.eglGetPlatformDisplay(SURFACELESS, None, None))
    if not egl.eglInitialize(screen, None, None):
        return ""
    egl.eglBindAPI(OPENGL)
    context = ctypes.c_void_p(egl.eglCreateContext(screen, None, None, None))
    egl.eglMakeCurrent(screen, None, None, context)
    text = (gl.glGetString(RENDERER) or b"").decode()
    return text[text.index("(") + 1:text.rindex(")")] if text.startswith("D3D12") and "(" in text else ""


def sends():
    import media

    pipeline = media.Gst.parse_launch(TEST.format(encoder=media.CARD.format(bitrate=2000)))
    pipeline.set_state(media.Gst.State.PLAYING)
    kinds = media.Gst.MessageType.EOS | media.Gst.MessageType.ERROR
    message = pipeline.get_bus().timed_pop_filtered(8 * media.Gst.SECOND, kinds)
    pipeline.set_state(media.Gst.State.NULL)
    return bool(message) and message.type == media.Gst.MessageType.EOS


def ask(what, extra=None):
    try:
        done = subprocess.run([sys.executable, __file__, what], env={**os.environ, **(extra or {})}, capture_output=True, text=True, timeout=20)
        return json.loads(done.stdout.strip().split("\n")[-1])
    except (subprocess.TimeoutExpired, ValueError, IndexError):
        return ""


def use(programs, picture):
    """Decides what the card does from now on and tells the starters of the browsers."""
    known = found() if programs or picture else {"name": "", "picture": False}
    state["programs"] = variables(known["name"].split(" ")[0]) if programs and known["name"] else {}
    state["picture"] = picture and known["picture"]
    if state["programs"]:
        with open(ON, "w") as out:
            out.write("".join(f"export {key}={value}\n" for key, value in state["programs"].items()))
    elif os.path.exists(ON):
        os.remove(ON)
    return known


def found():
    names = [ask("name", variables(brand)) for brand in ("NVIDIA", "AMD", "")] if os.path.isdir(WINDOWS) else []
    best = next((text for text in names if text and "Microsoft" not in text), "")
    return {"name": best, "picture": bool(best) and ask("sends") is True}


if __name__ == "__main__":
    print(json.dumps({"name": name, "sends": sends, "found": found}[sys.argv[1]]()))
