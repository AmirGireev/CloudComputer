// Puts the shared screen, the other screens and all actions on one page.
import { ArrowLeft, Bot, ChevronDown, ChevronRight, ChevronUp, FolderOpen, GitBranch, GitMerge, History as HistoryIcon, Keyboard, LayoutGrid, Maximize, Minimize, MonitorPlay, Package, Settings, UserPlus, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { AskAi, StopAi } from "./ai.tsx";
import { History } from "./history.tsx";
import { live, useLive, useReturn, type State } from "./live.ts";
import { Merge } from "./merge.tsx";
import { OwnHome, OwnPc } from "./ownpc.tsx";
import { Files, Invite, NewBranch } from "./panels.tsx";
import { Programs } from "./programs.tsx";
import { Panel, Scene } from "./parts.tsx";
import { PcSettings } from "./rules.tsx";
import { FloatWindow, openWindow, Screens, useFloats, type Pulled } from "./screens.tsx";
import { isPhone, Stage, type Target } from "./stage.tsx";

type Open = "" | "invite" | "files" | "programs" | "branch" | "merge" | "history" | "screens" | "more" | "ai" | "rules" | "ownpc";

// Guests without a screen of their own look at the screen of the host first.
function firstScreen(state: State | null, id: string): Target {
  const me = state?.people.find((p) => p.id === state.me), screens = state?.pcs.find((p) => p.id === id)?.screens ?? [];
  const host = screens.find((s) => state!.people.find((p) => p.id === s.person)?.host);
  return { pc: id, screen: me && !me.host && host && !screens.some((s) => s.person === me.id) ? host.screen : null };
}

export function Workspace(props: { id: string; go: (path: string) => void }) {
  const { state } = useLive(), pc = state?.pcs.find((p) => p.id === props.id);
  if (!state) return <main className="home"><p className="quiet">Connecting</p></main>;
  return pc?.own && state.people.find((p) => p.id === state.me)?.host ? <OwnHome pc={pc} go={props.go} /> : <Inside {...props} />;
}

function Inside({ id, go }: { id: string; go: (path: string) => void }) {
  const { state } = useLive();
  const [target, setTarget] = useState<Target>(() => firstScreen(live.state, id));
  const [at, setAt] = useState<{ screen: number; part: number } | null>(null);
  const { floats, add, change, raise } = useFloats();
  const [open, setOpen] = useState<Open>("");
  const [volume, setVolume] = useState(0);
  const [typing, setTyping] = useState(false);
  const [lost, setLost] = useState("");
  const [folded, setFolded] = useState(() => localStorage.getItem("folded") === "yes");
  const [attempt, setAttempt] = useState(0);
  const [full, setFull] = useState(false);
  const [bar, setBar] = useState(false);
  const phone = isPhone();
  const pc = state?.pcs.find((p) => p.id === target.pc);
  const me = state?.people.find((p) => p.id === state.me);

  useEffect(() => {
    const view = window.visualViewport;
    if (!phone || !view) return;
    const fit = () => document.documentElement.style.setProperty("--high", `${view.height}px`);
    fit();
    view.addEventListener("resize", fit);
    return () => {
      view.removeEventListener("resize", fit);
      document.documentElement.style.removeProperty("--high");
    };
  }, [phone]);
  useEffect(() => {
    if (shown.current.target.pc !== id) setTarget(firstScreen(live.state, id));
    setLost("");
  }, [id]);
  useEffect(() => {
    if (pc) document.title = `${pc.name} on Cloud-PC`;
    return () => void (document.title = "Cloud-PC");
  }, [pc?.name]);

  useEffect(() => {
    const left = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", left);
    return () => document.removeEventListener("fullscreenchange", left);
  }, []);
  useEffect(() => () => void (document.fullscreenElement && document.exitFullscreen().catch(() => {})), []);

  const shown = useRef({ target, at, lost });
  shown.current = { target, at, lost };
  const visit = useCallback((next: Target) => {
    const now = shown.current;
    setLost("");
    setOpen("");
    if (now.at && !now.lost && next.pc === now.target.pc && next.screen === now.target.screen && (next.part ?? now.at.part) === now.at.part) return document.querySelector<HTMLElement>(".frame .stage")?.focus();
    setAt(null);
    setTarget(next);
    if (next.pc !== id) go(`/pc/${next.pc}`);
  }, [go, id]);
  const onLost = useCallback((reason: string) => {
    setTarget((now) => (now.screen === null ? now : { pc: now.pc, screen: null }));
    setLost(reason);
  }, []);
  const onAt = useCallback((screen: number, part: number) => {
    setAt({ screen, part });
    setTarget((now) => (now.part === part ? now : { ...now, part }));
    setLost("");
  }, []);

  // Not every browser of a phone can fill the screen, there only the bars of Cloud-PC go away.
  const fill = () => {
    const on = phone ? !full : !document.fullscreenElement;
    setBar(false);
    setFull(on);
    if (on) void document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
    else if (document.fullscreenElement) void document.exitFullscreen();
  };
  const again = () => {
    setLost("");
    setAttempt(attempt + 1);
  };
  useReturn(pc, lost, again);

  if (!state || !me) return null;
  if (!pc && me.banned.length) return <Scene><h1>Not right now</h1><p>The host does not let you in. This page opens the PC as soon as you may come back.</p></Scene>;
  if (!pc) return <Scene><h1>This PC is gone</h1><p>It was deleted, or you are not invited.</p><button type="button" className="main" onClick={() => go("/")}>Back to all PCs</button></Scene>;

  const screen = pc.screens.find((s) => s.screen === at?.screen);
  const owner = state.people.find((p) => p.id === screen?.person);
  const locked = !pc.may.start && (pc.status === "off" || pc.status === "error");
  const waiting = pc.status === "starting" || pc.status === "busy";
  const own = !screen || screen.person === me.id;
  const family = state.pcs.filter((p) => p.root === pc.root).sort((a, b) => a.createdAt - b.createdAt);
  const part = screen?.parts.find((p) => p.part === at?.part);
  const close = () => setOpen("");
  const fold = () => {
    localStorage.setItem("folded", folded ? "no" : "yes");
    setFolded(!folded);
  };

  const ownPc = screen?.own, watching = ownPc ? !ownPc.allowed.includes(me.id) : part?.watchOnly === true;
  const several = (screen?.parts.length ?? 0) > 1 ? ` ${screen!.parts.findIndex((p) => p.part === at?.part) + 1}` : "";
  const toWindow = (pulled: Pulled, place?: { screenX: number; screenY: number }) => {
    if (!openWindow(pulled, place)) return;
    for (const float of floats) if (float.pc === pulled.pc && float.screen === pulled.screen && float.part === pulled.part) change(float.key, null);
    const next = own && screen?.screen === pulled.screen && at?.part === pulled.part && screen.parts.find((p) => p.part !== pulled.part);
    if (next) visit({ pc: pc.id, screen: null, part: next.part });
  };
  const toBig = ({ pc: there, screen: number, part }: Pulled) => {
    const mine = state.pcs.find((p) => p.id === there)?.screens.find((s) => s.screen === number)?.person === me.id;
    visit({ pc: there, screen: mine ? null : number, part });
  };
  const screens = <Screens family={family} people={state.people} me={me} phone={phone} current={{ pc: pc.id, screen: at?.screen ?? null, part: at?.part ?? null }} visit={visit} onAdd={() => setTarget({ pc: pc.id, screen: null, part: "new", ask: Date.now() })} onOwnPc={() => setOpen("ownpc")} onPull={add} onWindow={toWindow} />;
  const lock = own && screen && (
    <label className="switch"><input type="checkbox" checked={part?.watchOnly === true} onChange={(e) => live.send({ t: "watchOnly", on: e.target.checked })} />Others can only watch</label>
  );
  const mayBring = pc.may.copy || pc.createdBy === me.id, mayScreen = !pc.own && pc.may.screens > 0;
  const copy = !pc.own && pc.rules.copies > 0 && <Tool icon={<GitBranch />} text={phone ? "Copy" : "Try in a copy"} disabled={family.length > pc.rules.copies} title={family.length > pc.rules.copies ? "No more copies allowed" : undefined} onClick={() => setOpen("branch")} />;
  const tools = (
    <>
      {mayScreen && <Tool icon={<Bot />} text="Ask AI" onClick={() => setOpen("ai")} />}
      {!phone && copy}
      {family.length > 1 && mayBring && <Tool icon={<GitMerge />} text="Merge" onClick={() => setOpen("merge")} />}
      {!pc.own && mayBring && <Tool icon={<HistoryIcon />} text="History" onClick={() => setOpen("history")} />}
      {!pc.own && <Tool icon={<FolderOpen />} text="Files" onClick={() => setOpen("files")} />}
      {pc.may.programs && <Tool icon={<Package />} text="Add programs" onClick={() => setOpen("programs")} />}
      {pc.may.invite && <Tool icon={<UserPlus />} text="Invite" onClick={() => setOpen("invite")} />}
      {me.host && <Tool icon={<Settings />} text="Settings" onClick={() => setOpen("rules")} />}
      {(ownPc ? ownPc.sound && screen!.person !== `pc-${me.id}` : !pc.own) && <Sound volume={volume} onChange={setVolume} />}
    </>
  );

  return (
    <div className="workspace" style={{ "--owner": owner?.color ?? me.color } as CSSProperties} data-phone={phone} data-typing={typing} data-folded={folded && !phone} data-full={phone && full}>
      <div className="frame" data-spot={at ? JSON.stringify({ pc: pc.id, screen: at.screen }) : undefined}>
        <div className="tab">
          <div className="side">
            <button type="button" className="icon" aria-label="All PCs" title="All PCs" onClick={() => go("/")}><ArrowLeft /></button>
            {screen && !ownPc && (own || !part?.watchOnly) && <button type="button" className="icon" aria-label="Programs and search" title="Programs and search" onClick={() => (live.send({ t: "menu" }), document.querySelector<HTMLElement>(".frame .stage")?.focus())}><LayoutGrid /></button>}
          </div>
          <p className="middle"><strong>{pc.name}</strong><span>{own ? "Your screen" : ownPc ? `${owner?.name ?? "Own PC"}: ${ownPc.title}` : `${owner?.name ?? "Someone"}'s screen`}{several}{watching && !own ? ", watching only" : ""}</span></p>
          <div className="side end">
          {pc.note && pc.status !== "starting" && <span className="note" role="status"><span className="working" />{pc.note}</span>}
          {state.helper?.status === "working" && <StopAi helper={state.helper} />}
          {!phone && lock}
          {!own && mayScreen && <button type="button" className="small" onClick={() => visit({ pc: pc.id, screen: null })}>{pc.screens.some((s) => s.person === me.id) ? "My screen" : "Add my screen"}</button>}
          </div>
        </div>
        {lost ? (
          <div className="stage"><div className="veil solid">
            <p>{waiting ? pc.note || "Starting" : lost}</p>
            {!locked && !waiting && <button type="button" className="main" onClick={again}>{pc.status !== "on" ? "Turn it on" : mayScreen ? "Open my screen" : "Try again"}</button>}
          </div></div>
        ) : <Stage key={attempt} full={full} target={target} volume={volume} typing={typing} onTyping={setTyping} onAt={onAt} onLost={onLost} />}
      </div>
      {phone && full && !typing && <button type="button" className="handle" aria-label={bar ? "Hide tools" : "Show tools"} aria-expanded={bar} onClick={() => setBar(!bar)}>{bar ? <ChevronDown /> : <ChevronRight />}</button>}
      <nav className="shelf" aria-label="Screens and tools" data-open={bar} onClick={() => setBar(false)}>
        {phone ? (
          <>
            <Tool icon={<MonitorPlay />} text="Screens" onClick={() => setOpen("screens")} />
            <Tool icon={<Keyboard />} text="Keyboard" pressed={typing} onClick={() => setTyping(!typing)} />
            {!pc.own && <Tool icon={<FolderOpen />} text="Files" onClick={() => setOpen("files")} />}
            {pc.parent ? mayBring && <Tool icon={<GitMerge />} text="Merge" onClick={() => setOpen("merge")} /> : copy}
            <Tool icon={<LayoutGrid />} text="More" onClick={() => setOpen("more")} />
            {full && <Tool icon={<Minimize />} text="Exit" onClick={fill} />}
          </>
        ) : (
          <>
            <button type="button" className="fold" aria-expanded={!folded} aria-label={folded ? "Show screens and tools" : "Hide screens and tools"} title={folded ? "Show screens and tools" : "Hide screens and tools"} onClick={fold}>{folded ? <ChevronUp /> : <ChevronDown />}</button>
            {!folded && screens}
            {!folded && <div className="tools">{tools}<Tool icon={<Maximize />} text="Full screen" onClick={fill} /></div>}
          </>
        )}
      </nav>
      {!phone && floats.map((float, level) => <FloatWindow key={float.key} float={float} level={level} onChange={change} onRaise={raise} onBig={(f) => (change(float.key, null), toBig(f))} onWindow={toWindow} />)}
      {open === "rules" && <PcSettings pc={pc} onClose={close} />}
      {open === "screens" && <Panel title="Screens" onClose={close}>{screens}{lock}</Panel>}
      {open === "more" && <Panel title="More" onClose={close}><div className="tool-list">{tools}{!full && <Tool icon={<Maximize />} text="Full screen" onClick={() => (close(), fill())} />}</div></Panel>}
      {open === "invite" && <Invite pc={pc} onClose={close} />}
      {open === "ai" && <AskAi pc={pc} helper={state.helper} onClose={close} onWatch={(number) => visit({ pc: pc.id, screen: number })} part={own ? at?.part ?? null : pc.screens.find((s) => s.person === me.id)?.parts[0]?.part ?? null} />}
      {open === "files" && <Files pc={pc} onClose={close} />}
      {open === "programs" && <Programs pc={pc} onClose={close} />}
      {open === "branch" && <NewBranch pc={pc} onClose={close} onDone={(next) => visit({ pc: next, screen: null })} />}
      {open === "merge" && family.length > 1 && <Merge pc={pc} family={family} onClose={close} onDone={(into) => visit({ pc: into.id, screen: null })} />}
      {open === "ownpc" && <OwnPc pc={pc} onClose={close} />}
      {open === "history" && <History pc={pc} onClose={close} />}
    </div>
  );
}

function Sound({ volume, onChange }: { volume: number; onChange: (volume: number) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const change = (next: number) => {
    onChange(next);
    if (next) localStorage.setItem("volume", String(next));
  };
  const turnOn = () => change(Number(localStorage.getItem("volume")) || 70);
  return (<>
    <button ref={button} type="button" className="tool" aria-pressed={volume > 0} popoverTarget="volume">{volume ? <Volume2 /> : <VolumeX />}<span>{volume ? "Sound on" : "Sound off"}</span></button>
    <div id="volume" className="volume" popover="auto" onBeforeToggle={(e) => {
      if (e.newState !== "open") return;
      if (typeof AudioDecoder === "undefined") {
        e.preventDefault();
        return live.toast("Sound needs an https link or a newer browser.", "problem");
      }
      const at = button.current!.getBoundingClientRect();
      e.currentTarget.style.left = `${Math.max(12, Math.min(innerWidth - 284, at.left + at.width / 2 - 136))}px`;
      e.currentTarget.style.bottom = `${innerHeight - at.top + 8}px`;
      if (!volume) turnOn();
    }}>
      <button type="button" className="icon" aria-label={volume ? "Turn sound off" : "Turn sound on"} onClick={() => (volume ? change(0) : turnOn())}>{volume ? <Volume2 /> : <VolumeX />}</button>
      <input type="range" min={0} max={100} value={volume} aria-label="Volume" onChange={(e) => change(Number(e.target.value))} />
      <output>{volume}</output>
    </div>
  </>);
}

function Tool({ icon, text, pressed, ...rest }: { icon: React.ReactNode; text: string; onClick: () => void; pressed?: boolean; disabled?: boolean; title?: string }) {
  return <button type="button" className="tool" aria-pressed={pressed} {...rest}>{icon}<span>{text}</span></button>;
}
