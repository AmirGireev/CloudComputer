// Lets a person who was allowed to use this Windows computer, next to the owner's own mouse.
import { screen } from "electron";
import koffi from "koffi";
import type { Steer } from "../shared/protocol.ts";
import { catcher } from "./caught.ts";
import { charOf, keyOf, type Key } from "./keys.ts";

const MOVE = 0x1, WHEEL = 0x800, SIDEWAYS = 0x1000, VIRTUAL = 0x4000, ABSOLUTE = 0x8000, UP = 2, UNICODE = 4, EXTENDED = 1;
const BUTTONS = [[1, 0x2, 0x4], [2, 0x20, 0x40], [4, 0x8, 0x10]] as const;
const WHEELS = [[8, WHEEL, 120], [16, WHEEL, -120], [32, SIDEWAYS, -120], [64, SIDEWAYS, 120]] as const;

interface Goal {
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
  cursor: user.func("__stdcall", "GetCursorInfo", "int", ["void *"]),
  cage: user.func("__stdcall", "GetClipCursor", "int", ["void *"]),
  metric: user.func("__stdcall", "GetSystemMetrics", "int", ["int"]),
  front: user.func("__stdcall", "GetForegroundWindow", "intptr", []),
  toFront: user.func("__stdcall", "SetForegroundWindow", "int", ["intptr"]),
  under: user.func("__stdcall", "WindowFromPoint", "intptr", [POINT]),
  top: user.func("__stdcall", "GetAncestor", "intptr", ["intptr", "uint"]),
  small: user.func("__stdcall", "IsIconic", "int", ["intptr"]),
  show: user.func("__stdcall", "ShowWindow", "int", ["intptr", "int"]),
  frame: dwm.func("__stdcall", "DwmGetWindowAttribute", "int", ["intptr", "uint", "void *", "uint"]),
};

const CALM = 700, SETTLE = 40;
interface Spot {
  x: number;
  y: number;
}

let goal: Goal = {}, buttons = 0;
let mine: Spot = { x: 0, y: 0 }, placed: (Spot & { at: number }) | null = null, movedAt = 0;
let caught = false, isCaught = catcher(), before: Spot = { x: 0, y: 0 };
const held = new Map<number, Key | null>();

export function aim(next: Goal) {
  letGo();
  goal = next;
  mine = before = position();
  placed = null;
  caught = false;
  isCaught = catcher();
}

function position() {
  const spot = { x: 0, y: 0 };
  call.position(spot);
  return spot;
}

const far = (a: Spot, b: Spot) => Math.abs(a.x - b.x) > 2 || Math.abs(a.y - b.y) > 2;
const desk = () => [76, 77, 78, 79].map((index) => call.metric(index)) as [number, number, number, number];

function hidden() {
  const info = Buffer.alloc(24);
  info.writeUInt32LE(24, 0);
  if (!call.cursor(info)) return false;
  const shown = info.readUInt32LE(4);
  return shown === 0 || (shown === 1 && info.readBigUInt64LE(8) === 0n);
}

function caged() {
  const cage = Buffer.alloc(16), [, , width, height] = desk();
  return !!call.cage(cage) && (cage.readInt32LE(8) - cage.readInt32LE(0) < width || cage.readInt32LE(12) - cage.readInt32LE(4) < height);
}

const holding = () => [1, 2, 4].some((code) => call.pressed(code) < 0);

// Windows has one mouse. While a guest uses it, the owner's place is remembered, and it jumps back as soon as the owner moves.
export function ownMouse() {
  const box = area(), now = position(), gone = hidden();
  if (!box) return null;
  const was = caught;
  caught = isCaught({ hidden: gone, caged: gone && caged(), moved: now.x !== before.x || now.y !== before.y });
  before = now;
  if (caught || was) {
    mine = now;
    placed = null;
  }
  if (caught) return { x: 0, y: 0, down: false, caught };
  if (gone || (placed && Date.now() - placed.at < SETTLE)) return null;
  if (far(now, placed ?? mine)) {
    movedAt = Date.now();
    mine = placed ? { x: mine.x + now.x - placed.x, y: mine.y + now.y - placed.y } : now;
    if (placed) giveBack();
  }
  return { x: (mine.x - box.x) / box.width, y: (mine.y - box.y) / box.height, down: !buttons && holding(), caught };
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
  if (caught) return click(act.buttons);
  const pressing = act.buttons & ~buttons, calm = Date.now() - movedAt > CALM;
  if (!buttons && (pressing ? holding() : !calm)) return;
  if (goal.window && pressing && !same(Number(call.under({ x, y })))) {
    call.toFront(goal.window);
    if (!same(Number(call.under({ x, y })))) return;
  }
  const [left, top, width, height] = desk();
  mouse(MOVE | ABSOLUTE | VIRTUAL, Math.round(((x - left) * 65535) / (width - 1)), Math.round(((y - top) * 65535) / (height - 1)));
  click(act.buttons);
  placed = { x, y, at: Date.now() };
  if (!buttons && !calm) giveBack();
}

function click(next: number) {
  for (const [mask, down, up] of BUTTONS) if ((next ^ buttons) & mask) mouse(next & mask ? down : up);
  for (const [mask, flag, step] of WHEELS) if (next & ~buttons & mask) mouse(flag, 0, 0, step);
  buttons = next;
}

// Turns the view of a game. Once the game lets go of the mouse, only held buttons are still let go.
function turn({ dx, dy, buttons: next }: { dx: number; dy: number; buttons: number }) {
  const here = caught && (!goal.window || same(Number(call.front())));
  if (here && (dx || dy)) mouse(MOVE, dx, dy);
  click(here ? next : next & buttons);
}

function press({ sym, down }: { sym: number; down: boolean }) {
  if (goal.window && down && !same(Number(call.front()))) return;
  if (!down && !held.has(sym)) return;
  const used = held.has(sym) ? held.get(sym)! : keyOf(sym, [...held.values()].map((other) => other?.code ?? 0));
  if (goal.window && (used?.code === 0x5b || used?.code === 0x5c)) return;
  if (down) held.set(sym, used);
  else held.delete(sym);
  if (used) return key(used.code, used.scan, (down ? 0 : UP) | (used.far ? EXTENDED : 0));
  const char = charOf(sym);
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
  else if ("dx" in act) turn(act);
  else point(act);
}
