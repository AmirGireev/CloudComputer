// Lets a person who was allowed to use this Windows computer, next to the owner's own mouse.
import { screen } from "electron";
import koffi from "koffi";
import type { Steer } from "../shared/protocol.ts";

const MOVE = 0x1, WHEEL = 0x800, SIDEWAYS = 0x1000, VIRTUAL = 0x4000, ABSOLUTE = 0x8000, UP = 2, UNICODE = 4, EXTENDED = 1;
const BUTTONS = [[1, 0x2, 0x4], [2, 0x20, 0x40], [4, 0x8, 0x10]] as const;
const WHEELS = [[8, WHEEL, 120], [16, WHEEL, -120], [32, SIDEWAYS, -120], [64, SIDEWAYS, 120]] as const;
const CONTROL = [0x11, 0x12, 0xa2, 0xa3, 0xa4, 0xa5];
const KEYS: Record<number, number> = {
  0xff08: 0x08, 0xff09: 0x09, 0xfe20: 0x09, 0xff0d: 0x0d, 0xff8d: 0x0d, 0xff1b: 0x1b, 0xffff: 0x2e, 0xff63: 0x2d, 0xff50: 0x24, 0xff57: 0x23, 0xff55: 0x21, 0xff56: 0x22,
  0xff51: 0x25, 0xff52: 0x26, 0xff53: 0x27, 0xff54: 0x28, 0xffe1: 0xa0, 0xffe2: 0xa1, 0xffe3: 0xa2, 0xffe4: 0xa3, 0xffe9: 0xa4, 0xffea: 0xa5, 0xfe03: 0xa5,
  0xffe5: 0x14, 0xffeb: 0x5b, 0xffec: 0x5c, 0xff67: 0x5d, 0xff61: 0x2c, 0xff13: 0x13, 0xff14: 0x91, 0xff7f: 0x90,
};
const FAR = new Set([0x2e, 0x2d, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, 0xa3, 0xa5, 0x5b, 0x5c, 0x5d]);

export interface Goal {
  display?: string;
  window?: number;
}

const POINT = koffi.struct("POINT", { x: "int", y: "int" });
const user = koffi.load("user32.dll"), dwm = koffi.load("dwmapi.dll");
const call = {
  send: user.func("__stdcall", "SendInput", "uint", ["uint", "void *", "int"]),
  position: user.func("__stdcall", "GetCursorPos", "int", [koffi.out(koffi.pointer(POINT))]),
  jump: user.func("__stdcall", "SetCursorPos", "int", ["int", "int"]),
  pressed: user.func("__stdcall", "GetAsyncKeyState", "short", ["int"]),
  metric: user.func("__stdcall", "GetSystemMetrics", "int", ["int"]),
  front: user.func("__stdcall", "GetForegroundWindow", "intptr", []),
  toFront: user.func("__stdcall", "SetForegroundWindow", "int", ["intptr"]),
  under: user.func("__stdcall", "WindowFromPoint", "intptr", [POINT]),
  top: user.func("__stdcall", "GetAncestor", "intptr", ["intptr", "uint"]),
  small: user.func("__stdcall", "IsIconic", "int", ["intptr"]),
  show: user.func("__stdcall", "ShowWindow", "int", ["intptr", "int"]),
  keyFor: user.func("__stdcall", "VkKeyScanW", "short", ["uint16"]),
  frame: dwm.func("__stdcall", "DwmGetWindowAttribute", "int", ["intptr", "uint", "void *", "uint"]),
};

const CALM = 700, SETTLE = 40;
interface Spot {
  x: number;
  y: number;
}

let goal: Goal = {}, buttons = 0;
let mine: Spot = { x: 0, y: 0 }, placed: (Spot & { at: number }) | null = null, movedAt = 0;
const held = new Map<number, number>();

export function aim(next: Goal) {
  letGo();
  goal = next;
  mine = position();
  placed = null;
}

function position() {
  const spot = { x: 0, y: 0 };
  call.position(spot);
  return spot;
}

const far = (a: Spot, b: Spot) => Math.abs(a.x - b.x) > 2 || Math.abs(a.y - b.y) > 2;
const holding = () => [1, 2, 4].some((code) => call.pressed(code) < 0);

// Windows has one mouse. While a guest uses it, the owner's place is remembered, and it jumps back as soon as the owner moves.
export function ownMouse() {
  const box = area(), now = position();
  if (!box || (placed && Date.now() - placed.at < SETTLE)) return null;
  if (far(now, placed ?? mine)) {
    movedAt = Date.now();
    mine = placed ? { x: mine.x + now.x - placed.x, y: mine.y + now.y - placed.y } : now;
    if (placed) giveBack();
  }
  return { x: (mine.x - box.x) / box.width, y: (mine.y - box.y) / box.height, down: !buttons && holding() };
}

function giveBack() {
  const { x, y } = buttons ? placed! : mine;
  call.jump(x, y);
  if (buttons) placed!.at = Date.now();
  else placed = null;
}

export function place() {
  const box = area();
  return box && screen.screenToDipRect(null, box);
}

function area() {
  if (goal.window) {
    const box = Buffer.alloc(16);
    if (call.small(goal.window)) call.show(goal.window, 9);
    if (call.frame(goal.window, 9, box, 16) !== 0) return null;
    const [left, top, right, bottom] = [0, 4, 8, 12].map((at) => box.readInt32LE(at)) as [number, number, number, number];
    return { x: left, y: top, width: right - left, height: bottom - top };
  }
  const display = screen.getAllDisplays().find((known) => String(known.id) === goal.display);
  return display ? screen.dipToScreenRect(null, display.bounds) : null;
}

const same = (window: number) => Number(call.top(window, 3)) === Number(call.top(goal.window!, 3));

function input(kind: 0 | 1, fill: (event: Buffer) => void) {
  const event = Buffer.alloc(40);
  event.writeUInt32LE(kind, 0);
  fill(event);
  call.send(1, event, 40);
}

const mouse = (flags: number, x = 0, y = 0, data = 0) => input(0, (event) => {
  event.writeInt32LE(x, 8);
  event.writeInt32LE(y, 12);
  event.writeInt32LE(data, 16);
  event.writeUInt32LE(flags, 20);
});

const key = (code: number, scan: number, flags: number) => input(1, (event) => {
  event.writeUInt16LE(code, 8);
  event.writeUInt16LE(scan, 10);
  event.writeUInt32LE(flags, 12);
});

function point(act: { x: number; y: number; buttons: number }) {
  const box = area();
  if (!box) return;
  const x = Math.round(box.x + act.x * (box.width - 1)), y = Math.round(box.y + act.y * (box.height - 1));
  const pressing = act.buttons & ~buttons, calm = Date.now() - movedAt > CALM;
  if (!buttons && (pressing ? holding() : !calm)) return;
  if (goal.window && pressing && !same(Number(call.under({ x, y })))) {
    call.toFront(goal.window);
    if (!same(Number(call.under({ x, y })))) return;
  }
  const [left, top, width, height] = [76, 77, 78, 79].map((index) => call.metric(index)) as [number, number, number, number];
  mouse(MOVE | ABSOLUTE | VIRTUAL, Math.round(((x - left) * 65535) / (width - 1)), Math.round(((y - top) * 65535) / (height - 1)));
  for (const [mask, down, up] of BUTTONS) if ((act.buttons ^ buttons) & mask) mouse(act.buttons & mask ? down : up);
  for (const [mask, flag, step] of WHEELS) if (pressing & mask) mouse(flag, 0, 0, step);
  buttons = act.buttons;
  placed = { x, y, at: Date.now() };
  if (!buttons && !calm) giveBack();
}

function press({ sym, down }: { sym: number; down: boolean }) {
  if (goal.window && down && !same(Number(call.front()))) return;
  const known = KEYS[sym] ?? (sym >= 0xffbe && sym <= 0xffd5 ? 0x70 + sym - 0xffbe : 0);
  if (goal.window && (known === 0x5b || known === 0x5c)) return;
  const char = sym < 0x100 ? sym : sym >= 0x01000000 ? sym - 0x01000000 : 0;
  const shortcut = CONTROL.some((code) => [...held.values()].includes(code));
  const code = known || (shortcut && char && char < 0x10000 ? Math.max(0, call.keyFor(char) & 0xff) : 0);
  if (down) held.set(sym, code);
  else if (!held.has(sym)) return;
  const used = held.get(sym)!;
  if (!down) held.delete(sym);
  if (used && used !== 0xff) return key(used, 0, (down ? 0 : UP) | (FAR.has(used) ? EXTENDED : 0));
  for (const unit of char ? String.fromCodePoint(char).split("") : []) key(0, unit.charCodeAt(0), UNICODE | (down ? 0 : UP));
}

function letGo() {
  for (const [mask, , up] of BUTTONS) if (buttons & mask) mouse(up);
  buttons = 0;
  for (const sym of [...held.keys()]) press({ sym, down: false });
}

export function steer(act: Steer) {
  if (!goal.display && !goal.window) return;
  if ("gone" in act) letGo();
  else if ("sym" in act) press(act);
  else point(act);
}
