// Puts the shared screen, the other screens and all actions on one page.
import { ArrowLeft, Eye, FolderOpen, GitBranch, GitMerge, Keyboard, LayoutGrid, Maximize, MonitorPlay, Package, UserPlus, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type { Pc, Person, ScreenInfo } from "../../shared/protocol.ts";
import { api, errorText, upload } from "./api.ts";
import { live, useLive } from "./live.ts";
import { Files, Invite, MergeBranch, NewBranch, Programs } from "./panels.tsx";
import { Panel, useTask } from "./parts.tsx";
import { isPhone, Stage, type Target } from "./stage.tsx";

type Open = "" | "invite" | "files" | "programs" | "branch" | "merge" | "screens" | "more";

export function Workspace({ id, go }: { id: string; go: (path: string) => void }) {
  const { state } = useLive();
  const [target, setTarget] = useState<Target>({ pc: id, screen: null });
  const [at, setAt] = useState<number | null>(null);
  const [open, setOpen] = useState<Open>("");
  const [sound, setSound] = useState(false);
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
  const onFiles = useCallback(async (files: File[]) => {
    for (const file of files) {
      try {
        live.toast(`Uploading ${file.name}`);
        await upload(`pcs/${target.pc}/file?path=${encodeURIComponent(`Desktop/${file.name}`)}`, file, () => {});
        live.toast(`${file.name} is on the PC's desktop`);
      } catch (problem) {
        live.toast(errorText(problem), "problem");
      }
    }
  }, [target.pc]);

  if (!state || !me) return <main className="home"><p className="quiet">Connecting to the host</p></main>;
  if (!pc) return <main className="join"><h1>This PC is gone</h1><p>It was deleted, or you are not invited to it.</p><button type="button" className="main" onClick={() => go("/")}>Back to all PCs</button></main>;

  const screen = pc.screens.find((s) => s.screen === at);
  const owner = state.people.find((p) => p.id === screen?.person);
  const own = !screen || screen.person === me.id;
  const family = state.pcs.filter((p) => p.root === pc.root).sort((a, b) => a.createdAt - b.createdAt);
  const parent = family.find((p) => p.id === pc.parent);
  const close = () => setOpen("");

  const screens = <Screens family={family} people={state.people} me={me} current={{ pc: pc.id, screen: at }} visit={visit} />;
  const tools = (
    <>
      <Tool icon={<GitBranch />} text="Branch off" onClick={() => setOpen("branch")} />
      {parent && <Tool icon={<GitMerge />} text="Merge back" onClick={() => setOpen("merge")} />}
      <Tool icon={<FolderOpen />} text="Files" onClick={() => setOpen("files")} />
      <Tool icon={<Package />} text="Add programs" onClick={() => setOpen("programs")} />
      <Tool icon={<UserPlus />} text="Invite" onClick={() => setOpen("invite")} />
      <Tool icon={sound ? <Volume2 /> : <VolumeX />} text={sound ? "Sound on" : "Sound off"} pressed={sound} onClick={() => {
        if (typeof AudioDecoder === "undefined") live.toast("Sound needs a secure link or a newer browser.", "problem");
        else setSound(!sound);
      }} />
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
          {own && screen && !phone && (
            <label className="switch"><input type="checkbox" checked={screen.watchOnly} onChange={(e) => live.send({ t: "watchOnly", on: e.target.checked })} />Others can only watch</label>
          )}
          {!own && <button type="button" className="small" onClick={() => visit({ pc: pc.id, screen: null })}>Back to my screen</button>}
        </div>
        {lost ? (
          <div className="stage"><div className="veil solid">
            <p>{lost}</p>
            <button type="button" className="main" onClick={() => (setLost(""), setAttempt(attempt + 1))}>{pc.status === "on" ? "Open my screen" : "Turn it on"}</button>
          </div></div>
        ) : <Stage key={attempt} target={target} sound={sound} typing={typing} onTyping={setTyping} onAt={onAt} onLost={onLost} onFiles={onFiles} />}
      </div>
      <nav className="shelf" aria-label="Screens and tools">
        {phone ? (
          <>
            <Tool icon={<MonitorPlay />} text="Screens" onClick={() => setOpen("screens")} />
            <Tool icon={<Keyboard />} text="Keyboard" pressed={typing} onClick={() => setTyping(!typing)} />
            <Tool icon={<FolderOpen />} text="Files" onClick={() => setOpen("files")} />
            <Tool icon={parent ? <GitMerge /> : <GitBranch />} text={parent ? "Merge" : "Branch"} onClick={() => setOpen(parent ? "merge" : "branch")} />
            <Tool icon={<LayoutGrid />} text="More" onClick={() => setOpen("more")} />
          </>
        ) : (
          <>
            {screens}
            <div className="tools">{tools}<Tool icon={<Maximize />} text="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())} /></div>
          </>
        )}
      </nav>
      {open === "screens" && <Panel title="Screens" onClose={close}>{screens}</Panel>}
      {open === "more" && <Panel title="More" onClose={close}><div className="tool-list">{tools}</div></Panel>}
      {open === "invite" && <Invite pc={pc} onClose={close} />}
      {open === "files" && <Files pc={pc} onClose={close} />}
      {open === "programs" && <Programs pc={pc} onClose={close} />}
      {open === "branch" && <NewBranch pc={pc} onClose={close} onDone={(next) => visit({ pc: next, screen: null })} />}
      {open === "merge" && parent && <MergeBranch pc={pc} parent={parent} onClose={close} onDone={() => visit({ pc: parent.id, screen: null })} />}
    </div>
  );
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
        {(mine || me.host) && !active && <button type="button" className="shut" onClick={() => void run("close", () => api("DELETE", `pcs/${pc.id}/screens/${screen.screen}`))}>Close</button>}
      </div>
    );
  };
  return (
    <div className="lanes">
      {family.map((pc) => (
        <section key={pc.id} className="lane" data-main={!pc.parent} data-here={pc.id === current.pc}>
          <h3>{pc.name}</h3>
          <div>
            {pc.screens.map((s) => card(pc, s))}
            {!pc.screens.some((s) => s.person === me.id) && (
              <button type="button" className="enter" onClick={() => visit({ pc: pc.id, screen: null })}>{pc.status === "on" ? "Work here" : pc.status === "starting" ? "Starting" : "Turn on"}</button>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
