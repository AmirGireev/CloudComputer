// Shows one screen of the shared PC with everybody's mouse pointers.
import { ChevronDown, FileDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { ToClient } from "../../shared/protocol.ts";
import { carryFrom, type Carried } from "./carry.ts";
import { attachInput, catchMouse, KEYS, press, symOf, type Point, type View } from "./input.ts";
import { live, useLive, type Line } from "./live.ts";
import { bestCodec, Player } from "./player.ts";
import { dropped, uploads } from "./uploads.tsx";
import { pairWindows } from "./windows.ts";

export type Target = { pc: string; screen: number | null; part?: number | "new"; ask?: number };
export const isPhone = () => matchMedia("(max-width: 760px), (max-height: 480px) and (pointer: coarse)").matches;

interface Props {
  line?: Line;
  float?: boolean;
  full?: boolean;
  target: Target;
  volume?: number;
  typing?: boolean;
  onTyping?: (on: boolean) => void;
  onAt?: (screen: number, part: number) => void;
  onLost: (reason: string) => void;
}

const nameOf = ({ pc, screen, part }: Target) => `${pc}/${screen}/${part}`;
const HOME: View = { zoom: 1, x: 0, y: 0 };

export function Stage({ line = live, float = false, full = false, target, volume = 0, typing, onTyping, onAt, onLost }: Props) {
  const { state } = useLive();
  const [connected, setConnected] = useState(line.connected);
  const [part, setPart] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  const filled = useRef(full);
  const asked = useRef(""), settled = useRef("");
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<Player>(null);
  const size = useRef({ width: 1280, height: 800 });
  const [shown, setShown] = useState({ width: 1280, height: 800 });
  const [fit, setFit] = useState({ width: 0, height: 0 });
  const [view, setViewState] = useState(HOME);
  const viewRef = useRef(HOME);
  const [ready, setReady] = useState(false);
  const [cursor, setCursor] = useState("default");
  const [pointers, setPointers] = useState<Extract<ToClient, { t: "cursors" }>["list"]>([]);
  const [carried, setCarried] = useState<Carried | null>(null);
  const number = useRef<number | null>(null);
  const [dropping, setDropping] = useState(false);
  const [touch, setTouch] = useState<(Point & { long: boolean; key: number }) | null>(null);
  const [phone] = useState(isPhone);
  const current = useRef(target);
  current.current = target;

  const pc = state?.pcs.find((p) => p.id === target.pc), screen = pc?.screens.find((s) => s.screen === target.screen);
  const mine = target.screen === null || screen?.person === state?.me;

  const own = pc?.screens.find((s) => s.screen === at)?.own, caught = !phone && !!own?.caught && own.allowed.includes(state?.me ?? ""), caughtRef = useRef(caught);
  caughtRef.current = caught;
  const [turning, setTurning] = useState(false);
  const me = state?.me ?? "", pleaded = !!own?.asked.includes(me), barred = !!own && screen?.person !== `pc-${me}` && !own.allowed.includes(me), barredRef = useRef(barred);
  const [tried, setTried] = useState(0);
  useEffect(() => {
    if (barredRef.current && !barred && own) live.toast("You can control it now.");
    barredRef.current = barred;
    setTried(0);
  }, [barred]);
  useEffect(() => {
    const timer = tried && !pleaded ? setTimeout(() => setTried(0), 8000) : 0;
    return () => clearTimeout(timer);
  }, [tried, pleaded]);
  useEffect(() => {
    const check = () => setTurning(document.pointerLockElement === canvas.current);
    document.addEventListener("pointerlockchange", check);
    return () => document.removeEventListener("pointerlockchange", check);
  }, []);
  useEffect(() => {
    if (!caught && document.pointerLockElement === canvas.current) document.exitPointerLock();
    else if (caught && document.activeElement === stage.current && navigator.userActivation?.isActive) void catchMouse(canvas.current!);
  }, [caught]);

  const setView = useCallback((next: View) => {
    viewRef.current = next;
    setViewState(next);
  }, []);

  const wantedSize = useCallback(() => {
    const box = stage.current!.getBoundingClientRect();
    const factor = phone ? Math.max(1, (box.width < box.height ? 540 : 960) / box.width) : 1;
    return { width: Math.round(box.width * factor), height: Math.round(box.height * factor) };
  }, [phone]);

  const connect = useCallback(async () => {
    const codec = await bestCodec();
    const { pc, screen, part } = current.current;
    settled.current = "";
    setReady(false);
    setView(HOME);
    setPointers([]);
    player.current?.reset();
    line.send({ t: "codec", codec });
    if (screen === null) {
      const size = wantedSize();
      asked.current = JSON.stringify(size);
      line.send({ t: "enter", pc, ...size, phone, part });
    } else line.send({ t: "view", pc, screen, side: float, part: part === "new" ? undefined : part });
  }, [line, float, phone, setView, wantedSize]);

  useEffect(() => {
    const p = new Player(canvas.current!, () => setReady(true), (giveUp) => line.send(giveUp ? { t: "codec", codec: "jpeg" } : { t: "keyframe" }), (width, height) => setShown({ width, height }));
    player.current = p;
    line.onPacket = (packet) => p.push(packet);
    return () => {
      line.onPacket = () => {};
      line.send({ t: "away" });
      p.close();
    };
  }, [line]);

  useEffect(() => {
    const check = () => setConnected(line.connected);
    line.onOpen = () => (check(), void connect());
    if (line.connected && settled.current !== nameOf(target)) line.onOpen();
    const timer = setInterval(check, 500);
    return () => {
      clearInterval(timer);
      line.onOpen = () => {};
    };
  }, [line, target.pc, target.screen, target.part, target.ask, connect]);

  useEffect(() => line.listen((m) => {
    if (m.t === "at" || m.t === "size") {
      size.current = { width: m.width, height: m.height };
      if (m.t === "at") {
        setShown(size.current);
        setCursor("default");
        number.current = m.screen;
        settled.current = nameOf({ ...current.current, part: m.part });
        setPart(m.part);
        setAt(m.screen);
        onAt?.(m.screen, m.part);
      }
    } else if (m.t === "shape") {
      setCursor(m.png ? `url(data:image/png;base64,${m.png}) ${m.x} ${m.y}, default` : "none");
    } else if (m.t === "cursors") setPointers(m.list);
    else if (m.t === "lost") onLost(m.reason);
    else if (m.t === "clip") void copyHere(m.text);
    else if (m.t === "problem") line.send({ t: "keyframe" });
  }), [line, onAt, onLost]);

  useLayoutEffect(() => {
    let timer = 0, calm = 0;
    const measure = (waiting = false) => {
      const box = stage.current!.getBoundingClientRect(), wide = box.width / shown.width;
      const scale = waiting && current.current.screen === null ? wide : Math.min(wide, box.height / shown.height);
      clearTimeout(calm);
      if (waiting) calm = window.setTimeout(measure, 2000);
      setFit({ width: shown.width * scale, height: shown.height * scale });
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const size = wantedSize(), text = JSON.stringify(size);
        if (current.current.screen !== null || !box.width || text === asked.current) return;
        const before = JSON.parse(asked.current || "{}") as Partial<typeof size>;
        if (phone && filled.current === full && before.width === size.width && Math.abs(size.height - before.height!) < before.height! * 0.12) return;
        asked.current = text;
        filled.current = full;
        line.send({ t: "size", ...size });
      }, 250);
    };
    measure();
    let first = true;
    const observer = new ResizeObserver(() => (first ? (first = false) : measure(true)));
    observer.observe(stage.current!);
    return () => {
      observer.disconnect();
      clearTimeout(calm);
      clearTimeout(timer);
    };
  }, [line, shown, phone, full, wantedSize]);

  useEffect(() => {
    const pair = mine && !phone ? pairWindows(target.pc, part, float, canvas.current!, () => size.current) : null;
    const detach = attachInput(line, stage.current!, canvas.current!, {
      size: () => size.current,
      view: () => viewRef.current,
      setView,
      leave: () => document.querySelector<HTMLElement>(".shelf button, .tab button")?.focus(),
      touched: (at, long) => !barredRef.current && setTouch({ ...at, long, key: performance.now() }),
      caught: () => caughtRef.current,
      cross: (e) => pair?.cross(e) ?? null,
      carry: phone ? undefined : carryFrom(target.pc, () => number.current, setCarried),
    });
    return () => {
      detach();
      setCarried(null);
      pair?.close();
    };
  }, [line, float, setView, phone, target.pc, mine, part]);

  const loud = volume > 0;
  useEffect(() => player.current?.setVolume(volume), [volume]);
  useEffect(() => line.send({ t: "sound", on: loud }), [line, loud, target.pc, target.screen, target.part]);

  const waiting = !connected ? "Reconnecting to the host" : pc?.status === "starting" ? pc.note || `Starting ${pc.name}` : ready ? "" : "Opening the screen";
  const scale = fit.width / size.current.width;
  const tip = Math.max(0.45, Math.min(1, (fit.width * view.zoom) / 1000)) / view.zoom;

  return (<>
    {carried && createPortal(<div className="carried" data-low={carried.y > innerHeight - 90} style={{ left: Math.min(Math.max(carried.x, 0), innerWidth), top: Math.min(Math.max(carried.y, 0), innerHeight) }}><FileDown />{carried.text}</div>, document.body)}
    <div
      ref={stage}
      className="stage"
      tabIndex={0}
      role="application"
      aria-label="Screen of the shared PC. Press Control, Alt and Home to leave it."
      onPointerDown={() => barred && setTried(Date.now())}
      onDragOver={(e) => {
        if (own || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        void uploads.add(target.pc, "Desktop", dropped(e.dataTransfer), true);
      }}
    >
      <div className="picture" data-own={mine} style={{ width: fit.width, height: fit.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`, "--tip": tip, "--near": 1 / view.zoom } as CSSProperties}>
        <canvas ref={canvas} width={1280} height={800} style={{ cursor }} />
        {pointers.map((p) => {
          const person = state?.people.find((x) => x.id === p.person.replace(/^pc-/, ""));
          return person && (
            <div key={p.person} className="pointer" data-down={p.down} style={{ transform: `translate(${p.x * scale}px, ${p.y * scale}px)`, color: person.color }}>
              <svg width="20" height="22" viewBox="0 0 20 22" aria-hidden="true"><path d="M1.5 1.5v16l4.4-3.9 2.8 6.4 3.3-1.4-2.8-6.3h6z" fill="currentColor" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" /></svg>
              <span>{person.name}</span>
            </div>
          );
        })}
        {touch && <i key={touch.key} className="touch" data-long={touch.long} style={{ left: touch.x * scale, top: touch.y * scale }} onAnimationEnd={() => setTouch(null)} />}
      </div>
      {waiting && <div className="veil" role="status"><span className="working" />{waiting}</div>}
      {caught && !turning && !waiting && <p className="look">Click to look around. Esc frees your mouse.</p>}
      {barred && (tried > 0 || pleaded) && !waiting && (
        <div className="barred" role="status">
          <span>{pleaded ? "Waiting for a yes" : "You can only watch"}</span>
          {own!.steer && !pleaded && <button type="button" onClick={() => line.send({ t: "ask" })}>Ask to control</button>}
        </div>
      )}
      {dropping && <div className="veil drop">Drop to copy to the desktop</div>}
    </div>
    {typing && <PhoneKeys line={line} onClose={() => onTyping?.(false)} />}
  </>);
}

async function copyHere(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    live.toast("Text was copied on the PC", "info", navigator.clipboard && { label: "Copy it here too", run: () => void navigator.clipboard.writeText(text) });
  }
}

const EXTRA: [string, number, string?][] = [["Esc", KEYS.Escape], ["Tab", KEYS.Tab], ["←", KEYS.Left, "Left"], ["↑", KEYS.Up, "Up"], ["↓", KEYS.Down, "Down"], ["→", KEYS.Right, "Right"]];

function PhoneKeys({ line, onClose }: { line: Line; onClose: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [held, setHeld] = useState<number[]>([]);
  const heldRef = useRef(held);
  heldRef.current = held;
  const guard = "        ";

  const letGo = () => {
    for (const sym of heldRef.current) line.send({ t: "key", sym, down: false });
    setHeld([]);
  };
  const type = (sym: number) => {
    press(line, sym);
    if (heldRef.current.length) letGo();
  };
  useEffect(() => {
    area.current!.value = guard;
    area.current!.focus({ preventScroll: true });
    return letGo;
  }, []);

  const last = useRef(guard);
  const typed = (composing: boolean) => {
    const box = area.current!;
    const now = box.value;
    let same = 0;
    while (same < now.length && now[same] === last.current[same]) same++;
    for (let i = same; i < last.current.length; i++) type(KEYS.BackSpace);
    for (const char of now.slice(same)) type(symOf(char));
    last.current = now;
    if (composing || (now.length >= guard.length && now.length < 80)) return;
    box.value = last.current = guard;
    box.setSelectionRange(guard.length, guard.length);
  };
  const hold = (sym: number) => {
    const down = !heldRef.current.includes(sym);
    line.send({ t: "key", sym, down });
    setHeld((list) => (down ? [...list, sym] : list.filter((s) => s !== sym)));
  };
  const keep = (e: React.PointerEvent) => e.preventDefault();

  return (
    <div className="phone-keys">
      <textarea ref={area} aria-label="Type on the PC" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} onInput={(e) => typed((e.nativeEvent as InputEvent).isComposing)} onBlur={onClose} />
      <button type="button" aria-label="Hide keyboard" onClick={onClose}><ChevronDown /></button>
      {([["Ctrl", KEYS.Control], ["Alt", KEYS.Alt]] as const).map(([name, sym]) => (
        <button key={name} type="button" aria-pressed={held.includes(sym)} onPointerDown={keep} onClick={() => hold(sym)}>{name}</button>
      ))}
      {EXTRA.map(([name, sym, label = name]) => (
        <button key={name} type="button" aria-label={label} onPointerDown={keep} onClick={() => type(sym)}>{name}</button>
      ))}
    </div>
  );
}
