// Shows small live previews of all screens and lets people switch between them or pull them out.
import { ChevronLeft, ChevronRight, Eye, Maximize2, MonitorUp, PictureInPicture2, Plus, SquareArrowOutUpRight, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { Part, Pc, Person, ScreenInfo } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { Line, live, useLive } from "./live.ts";
import { Panel, useTask } from "./parts.tsx";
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
    <section className="float" data-spot={JSON.stringify({ pc: float.pc, screen: float.screen })} aria-label={`${name} on ${pc?.name}`} style={{ "--owner": owner?.color ?? "var(--line)", left: float.x, top: float.y, width: float.width, zIndex: 3 + level } as CSSProperties} onPointerDownCapture={() => onRaise(float.key)}>
      <header onPointerDown={start} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop}>
        <strong>{name}</strong><span>{pc?.name}{part?.watchOnly && owner?.id !== state?.me ? ", watching only" : ""}</span>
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
  onOwnPc: () => void;
  onPull: (pulled: Pulled, x?: number, y?: number) => void;
  onWindow: (pulled: Pulled, at?: { screenX: number; screenY: number }) => void;
}

interface Shown {
  screen: ScreenInfo;
  part: Part;
  index: number;
}

interface Closing {
  path: string;
  title: string;
  text: string;
}

export function Screens({ family, people, me, phone, current, visit, onAdd, onOwnPc, onPull, onWindow }: ScreensProps) {
  const { thumbs } = useLive();
  const { run } = useTask();
  const [fan, setFan] = useState<{ key: string; left: number; bottom: number } | null>(null);
  const [closing, setClosing] = useState<Closing | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number; picture?: string } | null>(null);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const timer = useRef(0);
  const later = (work: () => void, wait: number) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(work, wait);
  };
  const leave = () => later(() => !press.current && setFan(null), 260);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!fan) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as HTMLElement).closest?.(".fan, .pile")) setFan(null);
    };
    addEventListener("keydown", away, true);
    addEventListener("pointerdown", away, true);
    return () => {
      removeEventListener("keydown", away, true);
      removeEventListener("pointerdown", away, true);
    };
  }, [fan]);

  const ownerOf = (screen: ScreenInfo) => people.find((p) => p.id === screen.person);
  const nameOf = (screen: ScreenInfo) => (screen.person === me.id ? "You" : ownerOf(screen)?.name ?? "Guest");
  const colorOf = (screen: ScreenInfo) => ownerOf(screen)?.color ?? "var(--line)";
  const isActive = (pc: Pc, { screen, part }: Shown) => current.pc === pc.id && current.screen === screen.screen && current.part === part.part;

  const card = (pc: Pc, { screen, part, index }: Shown) => {
    const owner = ownerOf(screen), mine = screen.person === me.id, several = screen.parts.length > 1;
    const here = people.filter((p) => p.at?.pc === pc.id && p.at.screen === screen.screen && p.at.part === part.part && p.id !== screen.person);
    const picture = thumbs.get(`${pc.id}/${screen.screen}/${part.part}`);
    const active = isActive(pc, { screen, part, index });
    const pulled = { pc: pc.id, screen: screen.screen, part: part.part };
    const name = mine && several ? `Screen ${index + 1}` : `${nameOf(screen)}${several ? ` ${index + 1}` : ""}`;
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
      setFan(null);
      if (outside(e)) onWindow(pulled, e);
      else if (e.clientY < document.querySelector(".shelf")!.getBoundingClientRect().top) onPull(pulled, e.clientX - 220, e.clientY - 20);
    };
    const mayClose = mine ? several || !active : me.host || screen.person === `ai-${me.id}` || screen.person === `pc-${me.id}`;
    const askClose = () => setClosing({
      path: `pcs/${pc.id}/screens/${screen.screen}/${part.part}`,
      title: `Close ${mine ? (several ? `your screen ${index + 1}` : "your screen") : `${owner?.name ?? "this guest"}'s screen${several ? ` ${index + 1}` : ""}`}?`,
      text: screen.own ? "Nobody can see or control it any more." : several ? "Open windows move to the other screen. Nothing gets lost." : "All programs on it are closed. Anything that is not saved is lost.",
    });
    return (
      <div key={`${screen.screen}/${part.part}`} className="mini" data-spot={JSON.stringify({ pc: pc.id, screen: screen.screen })} style={{ "--owner": colorOf(screen) } as CSSProperties} data-active={active}>
        <button type="button" aria-current={active} aria-label={`${mine ? "Your screen" : `${owner?.name ?? "Someone"}'s screen`}${several ? ` ${index + 1}` : ""} on ${pc.name}`}
          onPointerDown={start} onPointerMove={move} onPointerUp={drop} onPointerCancel={() => (setGhost(null), (press.current = null))}
          onClick={() => !press.current?.moved && (setFan(null), screen.person === `pc-${me.id}` ? onOwnPc() : visit({ pc: pc.id, screen: mine ? null : screen.screen, part: part.part }))}>
          {picture ? <img src={picture} alt="" draggable={false} /> : <i />}
          <span>{name}{(screen.own ? !screen.own.allowed.includes(me.id) : part.watchOnly) && <Eye aria-label="Watching only" />}</span>
        </button>
        {here.length > 0 && <div className="dots">{here.map((p) => <b key={p.id} style={{ background: p.color }} title={p.name} />)}</div>}
        <div className="over">
          {!phone && <button type="button" title="Pull out" aria-label={`Pull out ${name}`} onClick={() => (setFan(null), onPull(pulled))}><PictureInPicture2 /></button>}
          {mayClose && <button type="button" title="Close this screen" aria-label={`Close ${name}`} onClick={askClose}><X /></button>}
        </div>
      </div>
    );
  };

  const pile = (pc: Pc, key: string, shown: Shown[], name: string) => {
    const top = shown.find((s) => isActive(pc, s)) ?? shown[0]!, picture = thumbs.get(`${pc.id}/${top.screen.screen}/${top.part.part}`);
    const colors = [...new Set(shown.map((s) => colorOf(s.screen)))], active = shown.some((s) => isActive(pc, s));
    const place = (box: Element) => {
      const { left, top } = box.getBoundingClientRect();
      setFan({ key, left, bottom: innerHeight - top });
    };
    return (
      <div key={key} className="mini pile" data-spot={JSON.stringify({ pc: pc.id, screen: top.screen.screen })} style={{ "--owner": colorOf(top.screen) } as CSSProperties} data-active={active} data-open={fan?.key === key}
        onPointerEnter={(e) => {
          const box = e.currentTarget;
          if (e.pointerType === "mouse") later(() => place(box), fan ? 0 : 140);
        }} onPointerLeave={(e) => e.pointerType === "mouse" && leave()}>
        <button type="button" aria-expanded={fan?.key === key} aria-label={`Show ${name === "You" ? `your ${shown.length} screens` : `the ${shown.length} screens of ${name}`}`} onClick={(e) => {
          clearTimeout(timer.current);
          place(e.currentTarget.parentElement!);
          if (!e.detail) setTimeout(() => document.querySelector<HTMLElement>(".fan button")?.focus());
        }}>
          {picture ? <img src={picture} alt="" draggable={false} /> : <i />}<span>{name}</span>
        </button>
        <b className="count" aria-hidden="true">{shown.length}</b>
        {colors.length > 1 && <div className="dots low">{colors.map((color) => <b key={color} style={{ background: color }} />)}</div>}
      </div>
    );
  };

  const groups = (pc: Pc) => pc.screens.map((screen) => ({ screen, key: `${pc.id}/${screen.screen}`, shown: screen.parts.map((part, index) => ({ screen, part, index })) }));
  const lane = (pc: Pc) => {
    const all = groups(pc), here = pc.id === current.pc, mine = pc.screens.find((s) => s.person === me.id);
    const full = (mine?.parts.length ?? 0) >= pc.rules.screens;
    const one = ({ screen, key, shown }: (typeof all)[number]) => (phone || shown.length < 2 ? shown.map((s) => card(pc, s)) : pile(pc, key, shown, nameOf(screen)));
    const first = here && !mine && pc.status === "on";
    return (
      <section key={pc.id} className="lane" data-main={!pc.parent} data-here={here}>
        <h3>{pc.name}</h3>
        <div>
          {!phone && !here && all.length > 1 ? pile(pc, pc.id, all.flatMap((group) => group.shown), "All screens") : (<>
            {all.filter((group) => group.screen === mine).map(one)}
            {here && mine && !phone && <button type="button" className="enter" disabled={full} title={full ? `Everyone can have ${pc.rules.screens} ${pc.rules.screens === 1 ? "screen" : "screens"} on this PC` : undefined} onClick={onAdd}><Plus />Add screen</button>}
            {first && <button type="button" className="enter" onClick={() => visit({ pc: pc.id, screen: null })}><Plus />Add my screen</button>}
            {here && !phone && !pc.screens.some((s) => s.person === `pc-${me.id}`) && <button type="button" className="enter" title="Show your own computer as one more screen" onClick={onOwnPc}><MonitorUp />My own PC</button>}
            {all.filter((group) => group.screen !== mine).map(one)}
          </>)}
          {!mine && !first && <button type="button" className="enter" disabled={!pc.may.start && pc.status !== "on" && pc.status !== "starting"} onClick={() => visit({ pc: pc.id, screen: null })}>{pc.status === "on" ? "Work here" : pc.status === "starting" ? "Starting" : pc.may.start ? "Turn on" : "Off"}</button>}
        </div>
      </section>
    );
  };

  const spread = fan && family.flatMap((pc) => {
    const all = groups(pc), found = fan.key === pc.id ? all : all.filter((group) => group.key === fan.key);
    return found.length && found.flatMap((group) => group.shown).length > 1 ? [{ pc, found }] : [];
  })[0];
  return (<>
    <Rail still={phone} many={family.length > 1} onMove={() => setFan(null)}>{family.map(lane)}</Rail>
    {spread && <div className="fan" style={{ left: Math.max(8, Math.min(fan.left - 12, innerWidth - spread.found.length * 136 - 24)), bottom: fan.bottom }} onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={(e) => e.pointerType === "mouse" && leave()}>
      {spread.found.map(({ key, shown }) => <div key={key}>{shown.map((s) => card(spread.pc, s))}</div>)}
    </div>}
    {ghost && <div className="ghost" style={{ left: ghost.x, top: ghost.y }}>{ghost.picture && <img src={ghost.picture} alt="" />}</div>}
    {closing && <Panel title={closing.title} onClose={() => setClosing(null)}>
      <p>{closing.text}</p>
      <footer>
        <button type="button" data-first onClick={() => setClosing(null)}>Keep it open</button>
        <button type="button" className="danger" onClick={() => (setClosing(null), void run("close", () => api("DELETE", closing.path)))}>Close screen</button>
      </footer>
    </Panel>}
  </>);
}

function Rail({ still, many, onMove, children }: { still: boolean; many: boolean; onMove: () => void; children: ReactNode }) {
  const rail = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const box = rail.current!;
    if (still) return;
    const look = () => {
      const left = box.scrollLeft > 4, right = box.scrollLeft + box.clientWidth < box.scrollWidth - 4;
      setMore((now) => (now.left === left && now.right === right ? now : { left, right }));
    };
    const turn = (e: WheelEvent) => {
      if (box.scrollWidth <= box.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      box.scrollBy({ left: e.deltaY });
    };
    const moved = () => (look(), onMove());
    const watch = new ResizeObserver(look), list = new MutationObserver(look);
    watch.observe(box);
    list.observe(box, { childList: true, subtree: true });
    box.addEventListener("scroll", moved, { passive: true });
    box.addEventListener("wheel", turn, { passive: false });
    look();
    return () => {
      watch.disconnect();
      list.disconnect();
      box.removeEventListener("scroll", moved);
      box.removeEventListener("wheel", turn);
    };
  }, [still]);
  const go = (way: number) => rail.current!.scrollBy({ left: way * rail.current!.clientWidth * 0.7, behavior: "smooth" });
  return (
    <div className="rail" data-left={more.left} data-right={more.right}>
      {more.left && <button type="button" className="slide" aria-label="Show screens to the left" onClick={() => go(-1)}><ChevronLeft /></button>}
      <div ref={rail} className="lanes" data-many={many}>{children}</div>
      {more.right && <button type="button" className="slide right" aria-label="Show screens to the right" onClick={() => go(1)}><ChevronRight /></button>}
    </div>
  );
}
