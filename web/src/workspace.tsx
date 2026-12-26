// Puts the shared screen, the other screens and all actions on one page.
import { ArrowLeft, Bot, Eye, FolderOpen, GitBranch, GitMerge, Keyboard, LayoutGrid, Maximize, MonitorPlay, MonitorUp, Package, UserPlus, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { Pc, Person, ScreenInfo } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { AskAi, StopAi } from "./ai.tsx";
import { live, useLive } from "./live.ts";
import { Files, Invite, MergeBranch, NewBranch, Programs } from "./panels.tsx";
import { Panel, Scene, useTask } from "./parts.tsx";
import { isPhone, Stage, type Target } from "./stage.tsx";
import { useUploads, type Item } from "./uploads.tsx";

type Open = "" | "invite" | "files" | "programs" | "branch" | "merge" | "screens" | "more" | "ai";

export function Workspace({ id, go }: { id: string; go: (path: string) => void }) {
  const { state } = useLive();
  const [target, setTarget] = useState<Target>({ pc: id, screen: null });
  const [at, setAt] = useState<number | null>(null);
  const [open, setOpen] = useState<Open>("");
  const [volume, setVolume] = useState(0);
  const [typing, setTyping] = useState(false);
  const [lost, setLost] = useState("");
  const [attempt, setAttempt] = useState(0);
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
    setTarget({ pc: id, screen: null });
    setLost("");
  }, [id]);
  useEffect(() => {
    if (pc) document.title = `${pc.name} on Cloud-PC`;
    return () => void (document.title = "Cloud-PC");
  }, [pc?.name]);

  const visit = useCallback((next: Target) => {
    setLost("");
    setOpen("");
    setAt(null);
    setTarget(next);
    if (next.pc !== id) go(`/pc/${next.pc}`);
  }, [go, id]);
  const onLost = useCallback((reason: string) => {
    setTarget((now) => (now.screen === null ? now : { pc: now.pc, screen: null }));
    setLost(reason);
  }, []);
  const onAt = useCallback((screen: number) => {
    setAt(screen);
    setLost("");
  }, []);
  const uploads = useUploads(target.pc);
  const onFiles = useCallback((items: Item[]) => void uploads.start("Desktop", items), [uploads.start]);

  if (!state || !me) return <main className="home"><p className="quiet">Connecting to the host</p></main>;
  if (!pc) return <Scene><h1>This PC is gone</h1><p>It was deleted, or you are not invited to it.</p><button type="button" className="main" onClick={() => go("/")}>Back to all PCs</button></Scene>;

  const screen = pc.screens.find((s) => s.screen === at);
  const owner = state.people.find((p) => p.id === screen?.person);
  const locked = !pc.mayStart && (pc.status === "off" || pc.status === "error");
  const own = !screen || screen.person === me.id;
  const family = state.pcs.filter((p) => p.root === pc.root).sort((a, b) => a.createdAt - b.createdAt);
  const parent = family.find((p) => p.id === pc.parent);
  const close = () => setOpen("");

  const addScreen = () => {
    if (!window.open(`/second/${pc.id}`, `cloudpc-second-${pc.id}`, "popup,width=1280,height=800")) live.toast("Your browser blocked the new window. Allow it in the address bar and try again.", "problem");
  };
  const other = screen?.second && (!own || phone) ? !target.second : null;
  const screens = <Screens family={family} people={state.people} me={me} current={{ pc: pc.id, screen: at }} visit={visit} />;
  const tools = (
    <>
      <Tool icon={<Bot />} text="Ask AI" onClick={() => setOpen("ai")} />
      <Tool icon={<GitBranch />} text="Try in a copy" onClick={() => setOpen("branch")} />
      {parent && <Tool icon={<GitMerge />} text="Bring back" onClick={() => setOpen("merge")} />}
      <Tool icon={<FolderOpen />} text="Files" onClick={() => setOpen("files")} />
      <Tool icon={<Package />} text="Add programs" onClick={() => setOpen("programs")} />
      <Tool icon={<UserPlus />} text="Invite" onClick={() => setOpen("invite")} />
      {own && !phone && <Tool icon={<MonitorUp />} text="Add screen" pressed={!!screen?.second} onClick={addScreen} />}
      <Sound volume={volume} onChange={setVolume} />
    </>
  );

  return (
    <div className="workspace" style={{ "--owner": owner?.color ?? me.color } as CSSProperties} data-phone={phone} data-typing={typing}>
      <div className="frame">
        <div className="tab">
          <button type="button" className="icon" aria-label="All PCs" onClick={() => go("/")}><ArrowLeft /></button>
          <strong>{pc.name}</strong>
          <span>{own ? "Your screen" : `${owner?.name ?? "Someone"}'s screen`}{screen?.watchOnly && !own ? ", watching only" : ""}</span>
          {pc.note && <span className="note" role="status"><span className="working" />{pc.note}</span>}
          {state.helper?.status === "working" && <StopAi helper={state.helper} />}
          {own && screen && !phone && (
            <label className="switch"><input type="checkbox" checked={screen.watchOnly} onChange={(e) => live.send({ t: "watchOnly", on: e.target.checked })} />Others can only watch</label>
          )}
          {other !== null && <button type="button" className="small" onClick={() => visit({ pc: pc.id, screen: own && !other ? null : at, second: other })}>{other ? "Show screen 2" : "Show screen 1"}</button>}
          {!own && <button type="button" className="small" onClick={() => visit({ pc: pc.id, screen: null })}>Back to my screen</button>}
        </div>
        {lost ? (
          <div className="stage"><div className="veil solid">
            <p>{lost}</p>
            {!locked && <button type="button" className="main" onClick={() => (setLost(""), setAttempt(attempt + 1))}>{pc.status === "on" ? "Open my screen" : "Turn it on"}</button>}
          </div></div>
        ) : <Stage key={attempt} target={target} volume={volume} typing={typing} onTyping={setTyping} onAt={onAt} onLost={onLost} onFiles={onFiles} />}
      </div>
      <nav className="shelf" aria-label="Screens and tools">
        {phone ? (
          <>
            <Tool icon={<MonitorPlay />} text="Screens" onClick={() => setOpen("screens")} />
            <Tool icon={<Keyboard />} text="Keyboard" pressed={typing} onClick={() => setTyping(!typing)} />
            <Tool icon={<FolderOpen />} text="Files" onClick={() => setOpen("files")} />
            <Tool icon={parent ? <GitMerge /> : <GitBranch />} text={parent ? "Bring back" : "Copy"} onClick={() => setOpen(parent ? "merge" : "branch")} />
            <Tool icon={<LayoutGrid />} text="More" onClick={() => setOpen("more")} />
          </>
        ) : (
          <>
            {screens}
            <div className="tools">{tools}<Tool icon={<Maximize />} text="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())} /></div>
          </>
        )}
      </nav>
      {uploads.progress !== null && <div className="sending" role="status"><span>Copying to the PC</span><progress value={uploads.progress} max={1} aria-label="Upload progress" /></div>}
      {uploads.dialog}
      {open === "screens" && <Panel title="Screens" onClose={close}>{screens}</Panel>}
      {open === "more" && <Panel title="More" onClose={close}><div className="tool-list">{tools}</div></Panel>}
      {open === "invite" && <Invite pc={pc} onClose={close} />}
      {open === "ai" && <AskAi pc={pc} helper={state.helper} onClose={close} onWatch={(number) => visit({ pc: pc.id, screen: number })} />}
      {open === "files" && <Files pc={pc} onClose={close} />}
      {open === "programs" && <Programs pc={pc} onClose={close} />}
      {open === "branch" && <NewBranch pc={pc} onClose={close} onDone={(next) => visit({ pc: next, screen: null })} />}
      {open === "merge" && parent && <MergeBranch pc={pc} parent={parent} onClose={close} onDone={() => visit({ pc: parent.id, screen: null })} />}
    </div>
  );
}

function Sound({ volume, onChange }: { volume: number; onChange: (volume: number) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const change = (next: number) => {
    onChange(next);
    if (next) localStorage.setItem("volume", String(next));
  };
  return (<>
    <button ref={button} type="button" className="tool" aria-pressed={volume > 0} popoverTarget="volume">{volume ? <Volume2 /> : <VolumeX />}<span>{volume ? "Sound on" : "Sound off"}</span></button>
    <div id="volume" className="volume" popover="auto" onBeforeToggle={(e) => {
      if (e.newState !== "open") return;
      if (typeof AudioDecoder === "undefined") {
        e.preventDefault();
        return live.toast("Sound needs a secure link or a newer browser.", "problem");
      }
      const at = button.current!.getBoundingClientRect();
      e.currentTarget.style.left = `${Math.max(12, Math.min(innerWidth - 284, at.left + at.width / 2 - 136))}px`;
      e.currentTarget.style.bottom = `${innerHeight - at.top + 8}px`;
      if (!volume) change(Number(localStorage.getItem("volume")) || 70);
    }}>
      <button type="button" className="icon" aria-label={volume ? "Turn sound off" : "Turn sound on"} onClick={() => change(volume ? 0 : Number(localStorage.getItem("volume")) || 70)}>{volume ? <Volume2 /> : <VolumeX />}</button>
      <input type="range" min={0} max={100} value={volume} aria-label="Volume" onChange={(e) => change(Number(e.target.value))} />
      <output>{volume}</output>
    </div>
  </>);
}

function Tool({ icon, text, onClick, pressed }: { icon: React.ReactNode; text: string; onClick: () => void; pressed?: boolean }) {
  return <button type="button" className="tool" aria-pressed={pressed} onClick={onClick}>{icon}<span>{text}</span></button>;
}

interface ScreensProps {
  family: Pc[];
  people: Person[];
  me: Person;
  current: { pc: string; screen: number | null };
  visit: (target: Target) => void;
}

function Screens({ family, people, me, current, visit }: ScreensProps) {
  const { thumbs } = useLive();
  const { run } = useTask();
  const card = (pc: Pc, screen: ScreenInfo) => {
    const owner = people.find((p) => p.id === screen.person);
    const mine = screen.person === me.id;
    const here = people.filter((p) => p.at?.pc === pc.id && p.at.screen === screen.screen && p.id !== screen.person);
    const picture = thumbs.get(`${pc.id}/${screen.screen}`);
    const active = current.pc === pc.id && current.screen === screen.screen;
    return (
      <div key={screen.screen} className="mini" style={{ "--owner": owner?.color ?? "var(--line)" } as CSSProperties} data-active={active}>
        <button type="button" aria-current={active} aria-label={`${mine ? "Your screen" : `${owner?.name ?? "Someone"}'s screen`} on ${pc.name}`} onClick={() => visit({ pc: pc.id, screen: mine ? null : screen.screen })}>
          {picture ? <img src={picture} alt="" /> : <i />}
          <span>{mine ? "You" : owner?.name ?? "Guest"}{screen.watchOnly && <Eye aria-label="Watching only" />}</span>
        </button>
        {here.length > 0 && <div className="dots">{here.map((p) => <b key={p.id} style={{ background: p.color }} title={p.name} />)}</div>}
        {(mine || me.host || screen.person === `ai-${me.id}`) && !active && <button type="button" className="shut" onClick={() => void run("close", () => api("DELETE", `pcs/${pc.id}/screens/${screen.screen}`))}>Close</button>}
      </div>
    );
  };
  return (
    <div className="lanes" data-many={family.length > 1}>
      {family.map((pc) => (
        <section key={pc.id} className="lane" data-main={!pc.parent} data-here={pc.id === current.pc}>
          <h3>{pc.name}</h3>
          <div>
            {pc.screens.map((s) => card(pc, s))}
            {!pc.screens.some((s) => s.person === me.id) && (
              <button type="button" className="enter" disabled={!pc.mayStart && pc.status !== "on" && pc.status !== "starting"} onClick={() => visit({ pc: pc.id, screen: null })}>{pc.status === "on" ? "Work here" : pc.status === "starting" ? "Starting" : pc.mayStart ? "Turn on" : "Off"}</button>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
