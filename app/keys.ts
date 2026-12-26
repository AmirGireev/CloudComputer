// Finds the real Windows key behind what a guest typed, because games only react to keys and not to text.
import koffi from "koffi";

const NAMED: Record<number, number> = {
  0xff08: 0x08, 0xff09: 0x09, 0xfe20: 0x09, 0xff0d: 0x0d, 0xff8d: 0x0d, 0xff1b: 0x1b, 0xffff: 0x2e, 0xff63: 0x2d, 0xff50: 0x24, 0xff57: 0x23, 0xff55: 0x21, 0xff56: 0x22,
  0xff51: 0x25, 0xff52: 0x26, 0xff53: 0x27, 0xff54: 0x28, 0xffe1: 0xa0, 0xffe2: 0xa1, 0xffe3: 0xa2, 0xffe4: 0xa3, 0xffe9: 0xa4, 0xffea: 0xa5, 0xfe03: 0xa5,
  0xffe5: 0x14, 0xffeb: 0x5b, 0xffec: 0x5c, 0xff67: 0x5d, 0xff61: 0x2c, 0xff13: 0x13, 0xff14: 0x91, 0xff7f: 0x90,
  0xff95: 0x24, 0xff96: 0x25, 0xff97: 0x26, 0xff98: 0x27, 0xff99: 0x28, 0xff9a: 0x21, 0xff9b: 0x22, 0xff9c: 0x23, 0xff9d: 0x0c, 0xff9e: 0x2d, 0xff9f: 0x2e,
  0xffaa: 0x6a, 0xffab: 0x6b, 0xffac: 0x6e, 0xffad: 0x6d, 0xffae: 0x6e, 0xffaf: 0x6f,
};
const FAR = new Set([0x2e, 0x2d, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, 0x6f, 0xa3, 0xa5, 0x5b, 0x5c, 0x5d]);
const SHIFT = [0xa0, 0xa1], CONTROL = [0xa2, 0xa3, 0xa4, 0xa5], CAPS = 0x14;

const user = koffi.load("user32.dll");
const call = {
  front: user.func("__stdcall", "GetForegroundWindow", "intptr", []),
  thread: user.func("__stdcall", "GetWindowThreadProcessId", "uint", ["intptr", "void *"]),
  layout: user.func("__stdcall", "GetKeyboardLayout", "intptr", ["uint"]),
  keyFor: user.func("__stdcall", "VkKeyScanExW", "short", ["uint16", "intptr"]),
  about: user.func("__stdcall", "MapVirtualKeyExW", "uint", ["uint", "uint", "intptr"]),
  state: user.func("__stdcall", "GetKeyState", "short", ["int"]),
};

export interface Key {
  code: number;
  scan: number;
  far: boolean;
}

export const charOf = (sym: number) => (sym < 0x100 ? sym : sym >= 0x01000000 ? sym - 0x01000000 : 0);

// Returns nothing when no single key gives this character here, then it has to go in as text.
export function keyOf(sym: number, held: number[], caps = (call.state(CAPS) & 1) === 1): Key | null {
  const layout = call.layout(call.thread(call.front(), null));
  const key = (code: number) => ({ code, scan: call.about(code, 0, layout) & 0xff, far: FAR.has(code) });
  const named = NAMED[sym] ?? (sym >= 0xffbe && sym <= 0xffd5 ? 0x70 + sym - 0xffbe : sym >= 0xffb0 && sym <= 0xffb9 ? 0x60 + sym - 0xffb0 : 0);
  if (named) return key(named);
  const char = charOf(sym);
  if (!char || char > 0xffff) return null;
  const found = call.keyFor(char, layout), code = found & 0xff;
  if (found === -1) return null;
  if (held.some((other) => CONTROL.includes(other))) return key(code);
  const letter = code >= 0x41 && code <= 0x5a, dead = call.about(code, 2, layout) >= 0x80000000;
  const shift = held.some((other) => SHIFT.includes(other)) !== (letter && caps);
  return !dead && found >> 8 === (shift ? 1 : 0) ? key(code) : null;
}
