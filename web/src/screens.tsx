// Shows small live previews of all screens and lets people switch between them or pull them out.
import { Eye, FoldHorizontal, Maximize2, PictureInPicture2, Plus, SquareArrowOutUpRight, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { Part, Pc, Person, ScreenInfo } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { Line, live, useLive } from "./live.ts";
import { useTask } from "./parts.tsx";
import { Stage, type Target } from "./stage.tsx";
import type { Item } from "./uploads.tsx";

const BAR = 38, SMALLEST = 220;
const nothing = () => {};

export interface Pulled {
  pc: string;
  screen: number;
  part: number;
}

interface Floating extends Pulled {
  key: number;
  x: number;
  y: number;
  width: number;
}

interface Current {
  pc: string;
  screen: number | null;
  part: number | null;
}

const outside = (e: { clientX: number; clientY: number }) => e.clientX < 0 || e.clientY < 0 || e.clientX > innerWidth || e.clientY > innerHeight;
const keep = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
let nextKey = 1;

export function openWindow({ pc, screen, part }: Pulled, at?: { screenX: number; screenY: number }) {
  const mine = live.state?.pcs.find((p) => p.id === pc)?.screens.find((s) => s.screen === screen)?.person === live.state?.me;
  const place = at ? `,left=${Math.round(at.screenX - 640)},top=${Math.round(at.screenY - 60)}` : "";
  const opened = window.open(`/screen/${pc}/${mine ? "me" : screen}/${part}`, `cloudpc-${pc}-${screen}-${part}`, `popup,width=1280,height=800${place}`);
  if (!opened) live.toast("Your browser blocked the new window. Allow it in the address bar and try again.", "problem");
  return !!opened;
}

export function useFloats() {
  const [floats, setFloats] = useState<Floating[]>([]);
  const add = useCallback((pulled: Pulled, x = innerWidth - 480, y = 80) => {
    const width = Math.min(440, innerWidth - 24);
    setFloats((list) => [...list.filter((f) => f.pc !== pulled.pc || f.screen !== pulled.screen || f.part !== pulled.part), { ...pulled, key: nextKey++, x: keep(x, 8, innerWidth - width - 8), y: keep(y, 8, innerHeight - 200), width }]);
  }, []);
  const change = useCallback((key: number, next: Partial<Floating> | null) => {
    setFloats((list) => (next ? list.map((f) => (f.key === key ? { ...f, ...next } : f)) : list.filter((f) => f.key !== key)));
  }, []);
  const raise = useCallback((key: number) => setFloats((list) => (list.at(-1)?.key === key ? list : [...list.filter((f) => f.key !== key), ...list.filter((f) => f.key === key)])), []);
  return { floats, add, change, raise };
}

interface FloatProps {
  float: Floating;
  level: number;
  onChange: (key: number, next: Partial<Floating> | null) => void;
  onRaise: (key: number) => void;
  onBig: (float: Pulled) => void;
  onWindow: (float: Pulled, at?: { screenX: number; screenY: number }) => void;
  onFiles: (items: Item[]) => void;
}

export function FloatWindow({ float, level, onChange, onRaise, onBig, onWindow, onFiles }: FloatProps) {
  const { state } = useLive();
  const [line] = useState(() => new Line());
  const grip = useRef<{ x: number; y: number; left: number; top: number; width: number } | null>(null);
  useEffect(() => {
    line.start();
    return () => line.stop();
  }, [line]);
  const close = useCallback(() => onChange(float.key, null), [float.key, onChange]);
  const pc = state?.pcs.find((p) => p.id === float.pc), screen = pc?.screens.find((s) => s.screen === float.screen);
  const owner = state?.people.find((p) => p.id === screen?.person), part = screen?.parts.find((p) => p.part === float.part);
  const gone = !!state && !part;
  useEffect(() => void (gone && close()), [gone, close]);
  const shape = part ? part.width / part.height : 1.6;

  const start = (e: PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grip.current = { x: e.clientX, y: e.clientY, left: float.x, top: float.y, width: float.width };
    onRaise(float.key);
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const from = grip.current;
    if (from) onChange(float.key, { x: from.left + e.clientX - from.x, y: Math.max(0, from.top + e.clientY - from.y) });
  };
  const drop = (e: PointerEvent<HTMLElement>) => {
    const from = grip.current;
    grip.current = null;
    if (!from) return;
    if (e.type === "pointerup" && outside(e)) return onWindow(float, e);
    onChange(float.key, { x: keep(float.x, 60 - float.width, innerWidth - 60), y: keep(float.y, 0, innerHeight - BAR) });
  };
  const size = (e: PointerEvent<HTMLElement>) => {
    const from = grip.current;
    if (from) onChange(float.key, { width: keep(from.width + Math.max(e.clientX - from.x, (e.clientY - from.y) * shape), SMALLEST, Math.min(innerWidth - 16, (innerHeight - BAR - 16) * shape)) });
  };
  const stop = () => void (grip.current = null);
  const name = owner?.id === state?.me ? "You" : owner?.name ?? "Someone";

  return (
    <section className="float" aria-label={`${name} on ${pc?.name}`} style={{ "--owner": owner?.color ?? "var(--line)", left: float.x, top: float.y, width: float.width, zIndex: 3 + level } as CSSProperties} onPointerDownCapture={() => onRaise(float.key)}>
      <header onPointerDown={start} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop}>
        <strong>{name}</strong><span>{pc?.name}{screen?.watchOnly && owner?.id !== state?.me ? ", watching only" : ""}</span>
        <button type="button" className="icon" title="Show it large" aria-label="Show it large" onClick={() => onBig(float)}><Maximize2 /></button>
        <button type="button" className="icon" title="Open in its own window" aria-label="Open in its own window" onClick={() => onWindow(float)}><SquareArrowOutUpRight /></button>
        <button type="button" className="icon" title="Put it back" aria-label="Put it back" onClick={close}><X /></button>
      </header>
      <div className="float-body" style={{ aspectRatio: shape }}>
        <Stage line={line} float target={float} volume={0} typing={false} onTyping={nothing} onAt={nothing} onLost={close} onFiles={onFiles} />
      </div>
      <i className="corner" onPointerDown={start} onPointerMove={size} onPointerUp={stop} onPointerCancel={stop} />
    </section>
  );
}

interface ScreensProps {
  family: Pc[];
  people: Person[];
  me: Person;
  phone: boolean;
  current: Current;
  visit: (target: Target) => void;
  onAdd: () => void;
  onPull: (pulled: Pulled, x?: number, y?: number) => void;
  onWindow: (pulled: Pulled, at?: { screenX: number; screenY: number }) => void;
}

export function Screens({ family, people, me, phone, current, visit, onAdd, onPull, onWindow }: ScreensProps) {
  const { thumbs } = useLive();
  const { run } = useTask();
  const [unfolded, setUnfolded] = useState<string[]>([]);
  const [ghost, setGhost] = useState<{ x: number; y: number; picture?: string } | null>(null);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const card = (pc: Pc, screen: ScreenInfo, part: Part, index: number) => {
    const owner = people.find((p) => p.id === screen.person), mine = screen.person === me.id, several = screen.parts.length > 1;
    const here = people.filter((p) => p.at?.pc === pc.id && p.at.screen === screen.screen && p.at.part === part.part && p.id !== screen.person);
    const picture = thumbs.get(`${pc.id}/${screen.screen}/${part.part}`);
    const active = current.pc === pc.id && current.screen === screen.screen && current.part === part.part;
    const pulled = { pc: pc.id, screen: screen.screen, part: part.part };
    const name = mine ? (several ? `Screen ${index + 1}` : "You") : `${owner?.name ?? "Guest"}${several ? ` ${index + 1}` : ""}`;
    const start = (e: PointerEvent<HTMLElement>) => {
      press.current = null;
      if (phone || e.pointerType === "touch" || e.button) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      press.current = { x: e.clientX, y: e.clientY, moved: false };
    };
    const move = (e: PointerEvent<HTMLElement>) => {
      const from = press.current;
      if (!from || !e.buttons || (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 8)) return;
      from.moved = true;
      setGhost({ x: e.clientX, y: e.clientY, picture });
    };
    const drop = (e: PointerEvent) => {
      const from = press.current;
      setGhost(null);
      if (!from?.moved) return void (press.current = null);
      setTimeout(() => (press.current = null));
      if (outside(e)) onWindow(pulled, e);
      else if (e.clientY < document.querySelector(".shelf")!.getBoundingClientRect().top) onPull(pulled, e.clientX - 220, e.clientY - 20);
    };
    const mayClose = mine ? several || !active : me.host || screen.person === `ai-${me.id}`;
    return (
      <div key={`${screen.screen}/${part.part}`} className="mini" style={{ "--owner": owner?.color ?? "var(--line)" } as CSSProperties} data-active={active}>
        <button type="button" aria-current={active} aria-label={`${mine ? "Your screen" : `${owner?.name ?? "Someone"}'s screen`}${several ? ` ${index + 1}` : ""} on ${pc.name}`}
          onPointerDown={start} onPointerMove={move} onPointerUp={drop} onPointerCancel={() => (setGhost(null), (press.current = null))}
          onClick={() => !press.current?.moved && visit({ pc: pc.id, screen: mine ? null : screen.screen, part: part.part })}>
          {picture ? <img src={picture} alt="" draggable={false} /> : <i />}
          <span>{name}{screen.watchOnly && <Eye aria-label="Watching only" />}</span>
        </button>
        {here.length > 0 && <div className="dots">{here.map((p) => <b key={p.id} style={{ background: p.color }} title={p.name} />)}</div>}
        <div className="over">
          {!phone && <button type="button" title="Pull out" aria-label={`Pull out ${name}`} onClick={() => onPull(pulled)}><PictureInPicture2 /></button>}
          {mayClose && <button type="button" title="Close this screen" aria-label={`Close ${name}`} onClick={() => void run("close", () => api("DELETE", `pcs/${pc.id}/screens/${screen.screen}/${part.part}`))}><X /></button>}
        </div>
      </div>
    );
  };

  const lane = (pc: Pc) => {
    const all = pc.screens.flatMap((screen) => screen.parts.map((part, index) => ({ screen, part, index })));
    const here = pc.id === current.pc, folded = !here && all.length > 1 && !unfolded.includes(pc.id);
    const mine = pc.screens.find((s) => s.person === me.id), own = all.filter((s) => s.screen === mine), others = all.filter((s) => s.screen !== mine);
    const full = (mine?.parts.length ?? 0) >= pc.rules.screens;
    const picture = all[0] && thumbs.get(`${pc.id}/${all[0].screen.screen}/${all[0].part.part}`);
    const colors = [...new Set(all.map(({ screen }) => people.find((p) => p.id === screen.person)?.color ?? "var(--line)"))];
    return (
      <section key={pc.id} className="lane" data-main={!pc.parent} data-here={here}>
        <h3>{pc.name}{!here && !folded && all.length > 1 && <button type="button" className="fold" title="Fold together" aria-label={`Fold the screens of ${pc.name} together`} onClick={() => setUnfolded(unfolded.filter((id) => id !== pc.id))}><FoldHorizontal /></button>}</h3>
        <div>
          {folded ? (
            <div className="mini stack" style={{ "--owner": colors[0] } as CSSProperties}>
              <button type="button" aria-expanded={false} aria-label={`Show the ${all.length} screens of ${pc.name}`} onClick={() => setUnfolded([...unfolded, pc.id])}>
                {picture ? <img src={picture} alt="" draggable={false} /> : <i />}<span>{all.length} screens</span>
              </button>
              <div className="dots">{colors.map((color) => <b key={color} style={{ background: color }} />)}</div>
            </div>
          ) : (<>
            {own.map(({ screen, part, index }) => card(pc, screen, part, index))}
            {here && mine && !phone && <button type="button" className="enter" disabled={full} title={full ? `Everyone can have ${pc.rules.screens} ${pc.rules.screens === 1 ? "screen" : "screens"} on this PC` : undefined} onClick={onAdd}><Plus />Add screen</button>}
            {others.map(({ screen, part, index }) => card(pc, screen, part, index))}
          </>)}
          {!mine && <button type="button" className="enter" disabled={!pc.may.start && pc.status !== "on" && pc.status !== "starting"} onClick={() => visit({ pc: pc.id, screen: null })}>{pc.status === "on" ? "Work here" : pc.status === "starting" ? "Starting" : pc.may.start ? "Turn on" : "Off"}</button>}
        </div>
      </section>
    );
  };
  return (<>
    <div className="lanes" data-many={family.length > 1}>{family.map(lane)}</div>
    {ghost && <div className="ghost" style={{ left: ghost.x, top: ghost.y }}>{ghost.picture && <img src={ghost.picture} alt="" />}</div>}
  </>);
}
