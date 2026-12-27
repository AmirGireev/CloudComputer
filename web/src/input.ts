// Turns mouse, touch and keyboard actions on the picture into input for the shared PC.
import Keyboard from "novnc-input/keyboard.js";
import type { Line } from "./live.ts";

export const KEYS = {
  BackSpace: 0xff08, Tab: 0xff09, Return: 0xff0d, Escape: 0xff1b, Left: 0xff51, Up: 0xff52, Right: 0xff53, Down: 0xff54,
  Control: 0xffe3, Alt: 0xffe9,
};
const CONTROL_RIGHT = 0xffe4;
const LEFT = 1, MIDDLE = 2, RIGHT = 4, UP = 8, DOWN = 16, WHEEL_LEFT = 32, WHEEL_RIGHT = 64;

export const press = (line: Line, sym: number) => {
  line.send({ t: "key", sym, down: true });
  line.send({ t: "key", sym, down: false });
};

export const symOf = (char: string) => {
  const code = char.codePointAt(0)!;
  if (code === 10) return KEYS.Return;
  return code < 0x100 ? code : 0x01000000 + code;
};

export async function catchMouse(canvas: HTMLCanvasElement) {
  try {
    await canvas.requestPointerLock({ unadjustedMovement: true });
  } catch (problem) {
    if ((problem as Error).name === "NotSupportedError") await Promise.resolve(canvas.requestPointerLock()).catch(() => {});
  }
}

export interface View {
  zoom: number;
  x: number;
  y: number;
}

interface Options {
  size: () => { width: number; height: number };
  view: () => View;
  setView: (view: View) => void;
  leave: () => void;
  touched: (at: Point, long: boolean) => void;
  cross: (e: MouseEvent) => Point | null;
  caught: () => boolean;
  carry?: { move: (e: PointerEvent) => void; back: () => void; release: (e: PointerEvent) => boolean };
}

export interface Point {
  x: number;
  y: number;
  part?: number;
}

export function attachInput(line: Line, stage: HTMLElement, canvas: HTMLCanvasElement, options: Options) {
  let buttons = 0;
  let queued: Point | null = null;
  let last: Point = { x: 0, y: 0 };
  const stop = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(target: HTMLElement, type: K, run: (e: HTMLElementEventMap[K]) => void, extra = {}) =>
    target.addEventListener(type, run, { signal: stop.signal, ...extra });

  const place = (clientX: number, clientY: number) => {
    const box = canvas.getBoundingClientRect();
    const { width, height } = options.size();
    return {
      x: Math.max(0, Math.min(width - 1, Math.round(((clientX - box.left) / box.width) * width))),
      y: Math.max(0, Math.min(height - 1, Math.round(((clientY - box.top) / box.height) * height))),
    };
  };
  const find = (e: PointerEvent) => (buttons && options.cross(e)) || place(e.clientX, e.clientY);
  const send = (at: Point, mask: number) => {
    queued = null;
    last = at;
    line.send({ t: "pointer", ...at, buttons: mask });
  };
  const flush = () => queued && send(queued, buttons);
  // While a game holds the mouse, only its way counts and not its place.
  let way: { x: number; y: number } | null = null;
  const turning = () => document.pointerLockElement === canvas;
  const turn = (mask = buttons) => {
    const { x, y } = way ?? { x: 0, y: 0 }, dx = Math.trunc(x), dy = Math.trunc(y);
    way = null;
    if (x !== dx || y !== dy) way = { x: x - dx, y: y - dy };
    line.send({ t: "turn", dx, dy, buttons: mask });
  };
  const act = (mask: number) => (turning() ? turn(mask) : send(last, mask));
  const wheel = (mask: number) => {
    act(buttons | mask);
    act(buttons);
  };
  document.addEventListener("pointerlockchange", () => {
    queued = way = null;
    if (turning() || !buttons) return;
    buttons = 0;
    turn();
  }, { signal: stop.signal });

  let ticking = false;
  const MASK = [LEFT, MIDDLE, RIGHT];
  on(canvas, "pointerdown", (e) => {
    if (e.pointerType === "touch") return;
    buttons |= MASK[e.button] ?? 0;
    if (turning()) return turn();
    stage.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    if (options.caught()) void catchMouse(canvas);
    send(place(e.clientX, e.clientY), buttons);
    e.preventDefault();
  });
  on(canvas, "pointermove", (e) => {
    if (e.pointerType === "touch") return;
    if (turning()) {
      if (!ticking) requestAnimationFrame(() => {
        ticking = false;
        if (turning()) turn();
      });
      ticking = true;
      way = { x: (way?.x ?? 0) + e.movementX, y: (way?.y ?? 0) + e.movementY };
      return;
    }
    if (!queued) requestAnimationFrame(flush);
    queued = find(e);
    if (!(buttons & LEFT) || !options.carry) return;
    const box = canvas.getBoundingClientRect();
    const inside = e.clientX >= box.left && e.clientX < box.right && e.clientY >= box.top && e.clientY < box.bottom;
    if (inside || queued.part !== undefined) options.carry.back();
    else options.carry.move(e);
  });
  const release = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    if (turning()) {
      buttons &= ~(MASK[e.button] ?? 0);
      return turn();
    }
    const at = find(e);
    if (e.type === "pointerup" && e.button === 0 && options.carry?.release(e)) press(line, KEYS.Escape);
    buttons &= ~(MASK[e.button] ?? 0);
    if (e.type === "pointercancel") buttons = 0;
    send(at, buttons);
  };
  on(canvas, "pointerup", release);
  on(canvas, "pointercancel", release);
  on(canvas, "contextmenu", (e) => e.preventDefault());

  let rest = { x: 0, y: 0 };
  on(canvas, "wheel", (e) => {
    e.preventDefault();
    flush();
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    rest = { x: rest.x + e.deltaX * unit, y: rest.y + e.deltaY * unit };
    for (let i = 0; i < 8 && Math.abs(rest.y) >= 50; i++) {
      wheel(rest.y > 0 ? DOWN : UP);
      rest.y -= Math.sign(rest.y) * 100;
    }
    for (let i = 0; i < 8 && Math.abs(rest.x) >= 50; i++) {
      wheel(rest.x > 0 ? WHEEL_RIGHT : WHEEL_LEFT);
      rest.x -= Math.sign(rest.x) * 100;
    }
  }, { passive: false });

  type Touching = { kind: "wait" | "scroll" | "drag" | "pinch" | "done"; x: number; y: number; timer: number; gap: number; view: View; middle: { x: number; y: number } };
  let touch: Touching | null = null;
  const middleOf = (e: TouchEvent) => ({ x: (e.touches[0]!.clientX + e.touches[1]!.clientX) / 2, y: (e.touches[0]!.clientY + e.touches[1]!.clientY) / 2 });
  const gapOf = (e: TouchEvent) => Math.hypot(e.touches[0]!.clientX - e.touches[1]!.clientX, e.touches[0]!.clientY - e.touches[1]!.clientY);

  on(canvas, "touchstart", (e) => {
    e.preventDefault();
    if (e.touches.length === 2) {
      if (touch) clearTimeout(touch.timer);
      if (touch?.kind === "drag") send(last, 0);
      touch = { kind: "pinch", x: 0, y: 0, timer: 0, gap: gapOf(e), view: options.view(), middle: middleOf(e) };
      return;
    }
    if (e.touches.length !== 1) return;
    const { clientX: x, clientY: y } = e.touches[0]!;
    touch = { kind: "wait", x, y, gap: 0, view: options.view(), middle: { x, y }, timer: 0 };
    const started = touch;
    started.timer = window.setTimeout(() => {
      if (touch !== started || started.kind !== "wait") return;
      started.kind = "drag";
      navigator.vibrate?.(15);
      send(place(x, y), LEFT);
      options.touched(last, true);
    }, 450);
  }, { passive: false });
  on(canvas, "touchmove", (e) => {
    e.preventDefault();
    if (!touch) return;
    if (touch.kind === "pinch" && e.touches.length === 2) {
      const box = stage.getBoundingClientRect();
      const now = middleOf(e);
      const zoom = Math.max(1, Math.min(5, touch.view.zoom * (gapOf(e) / touch.gap)));
      const ratio = zoom / touch.view.zoom;
      const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      const x = now.x - center.x - (touch.middle.x - center.x - touch.view.x) * ratio;
      const y = now.y - center.y - (touch.middle.y - center.y - touch.view.y) * ratio;
      const limit = { x: (box.width * (zoom - 1)) / 2, y: (box.height * (zoom - 1)) / 2 };
      options.setView({ zoom, x: Math.max(-limit.x, Math.min(limit.x, x)), y: Math.max(-limit.y, Math.min(limit.y, y)) });
      return;
    }
    const { clientX: x, clientY: y } = e.touches[0]!;
    if (touch.kind === "wait" && Math.hypot(x - touch.x, y - touch.y) > 10) {
      clearTimeout(touch.timer);
      touch.kind = "scroll";
      send(place(touch.x, touch.y), 0);
    }
    if (touch.kind === "drag") send(place(x, y), LEFT);
    if (touch.kind === "scroll") {
      while (Math.abs(y - touch.y) >= 24) {
        wheel(y < touch.y ? DOWN : UP);
        touch.y += Math.sign(y - touch.y) * 24;
      }
      while (Math.abs(x - touch.x) >= 24) {
        wheel(x < touch.x ? WHEEL_RIGHT : WHEEL_LEFT);
        touch.x += Math.sign(x - touch.x) * 24;
      }
    }
  }, { passive: false });
  const touchEnd = (e: TouchEvent) => {
    e.preventDefault();
    if (!touch) return;
    clearTimeout(touch.timer);
    if (touch.kind === "wait" && e.type === "touchend") {
      const at = place(touch.x, touch.y);
      send(at, 0);
      send(at, LEFT);
      send(at, 0);
      options.touched(at, false);
    }
    if (touch.kind === "drag") {
      const moved = Math.hypot(e.changedTouches[0]!.clientX - touch.x, e.changedTouches[0]!.clientY - touch.y) > 10;
      send(last, 0);
      if (!moved) {
        send(last, RIGHT);
        send(last, 0);
      }
    }
    touch = e.touches.length ? { ...touch, kind: "done" } : null;
  };
  on(canvas, "touchend", touchEnd, { passive: false });
  on(canvas, "touchcancel", touchEnd, { passive: false });

  let dead = false;
  on(stage, "keypress", (e) => {
    if (!dead) return;
    dead = false;
    e.preventDefault();
    if (e.key.length === 1) press(line, symOf(e.key));
  });
  let pasting = false;
  let control = false;
  const held = new Map<string, number>();
  let bare = false;
  const composed = (e: KeyboardEvent) => e.key.length === 1 && held.has("Control") && held.has("Alt")
    && (e.getModifierState("AltGraph") || !(e.ctrlKey && e.altKey) || "@€{}[]\\|~²³µ".includes(e.key));
  on(stage, "keyup", (e) => {
    if (e.key === "Control") control = false;
    held.delete(e.key);
    if (!held.size) bare = false;
  }, { capture: true });
  on(stage, "keydown", (e) => {
    if (e.target !== stage) return e.stopImmediatePropagation();
    control = e.ctrlKey;
    if (e.key === "Control" || e.key === "Alt") held.set(e.key, e.key === "Alt" ? KEYS.Alt : e.location === 2 ? CONTROL_RIGHT : KEYS.Control);
    else if (composed(e)) {
      // Ctrl and Alt together type a character on many keyboards, for the PC they would be a shortcut.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!bare) for (const sym of [...held.values()].reverse()) line.send({ t: "key", sym, down: false });
      bare = true;
      return press(line, symOf(e.key));
    } else if (bare) {
      bare = false;
      for (const sym of held.values()) line.send({ t: "key", sym, down: true });
    }
    if (e.key === "Dead" || (dead && e.key.length === 1)) {
      dead = true;
      return e.stopImmediatePropagation();
    }
    if (e.ctrlKey && e.altKey && e.key === "Home") {
      e.preventDefault();
      e.stopImmediatePropagation();
      return options.leave();
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "v") {
      e.stopImmediatePropagation();
      if (pasting) return;
      pasting = true;
      const shift = e.shiftKey;
      const finish = (event?: ClipboardEvent) => {
        clearTimeout(timer);
        document.removeEventListener("paste", finish);
        const text = event?.clipboardData?.getData("text/plain");
        event?.preventDefault();
        if (text) line.send({ t: "paste", text });
        setTimeout(() => {
          line.send({ t: "key", sym: KEYS.Control, down: true });
          press(line, shift ? 0x56 : 0x76);
          if (!control) line.send({ t: "key", sym: KEYS.Control, down: false });
          pasting = false;
        }, text ? 140 : 0);
      };
      const timer = setTimeout(finish, 120);
      document.addEventListener("paste", finish);
    }
  }, { capture: true });
  const keyboard = new Keyboard(stage);
  keyboard.onkeyevent = (sym, _code, down) => sym && line.send({ t: "key", sym, down });
  keyboard.grab();
  on(stage, "blur", () => window.dispatchEvent(new Event("cloudpc-keys-up")));
  const allUp = () => {
    held.clear();
    bare = false;
    keyboard.ungrab();
    keyboard.grab();
  };
  window.addEventListener("cloudpc-keys-up", allUp, { signal: stop.signal });

  return () => {
    stop.abort();
    keyboard.ungrab();
  };
}
