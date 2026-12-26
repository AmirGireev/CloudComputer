// Shows all shared PCs with their branches and lets the host add new ones.
import { FolderInput, Pencil, Plus, Power, Send, Settings as Gear, Trash2 } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import type { HostSettings, Pc, Setup } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { useLive } from "./live.ts";
import { HandOver, TakeOver } from "./panels.tsx";
import { Face, Panel, useTask } from "./parts.tsx";

export function Home({ go }: { go: (path: string) => void }) {
  const { state } = useLive();
  const me = state?.people.find((p) => p.id === state.me);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Pc | null>(null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [giving, setGiving] = useState<Pc | null>(null);
  const [open, setOpen] = useState<"" | "take" | "settings">("");
  const { busy, run } = useTask();

  useEffect(() => {
    if (!me?.host) return;
    let timer = 0, stopped = false;
    const check = async () => {
      const next = await api<Setup>("GET", "setup").catch(() => null);
      if (stopped) return;
      setSetup(next);
      timer = window.setTimeout(check, next?.docker === "ready" && next.image === "ready" ? 15_000 : 1500);
    };
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [me?.host]);

  if (!state || !me) return <main className="home"><p className="quiet">Connecting to the host</p></main>;
  const roots = state.pcs.filter((pc) => !pc.parent).sort((a, b) => Number(b.status === "on") - Number(a.status === "on") || a.createdAt - b.createdAt);
  const usable = !me.host || (setup?.docker === "ready" && setup.image === "ready");

  const first = (me.host && setup && !usable) || (usable && !roots.length);
  return (
    <main className="home" data-first={first}>
      <header className="home-head">
        <img src="/icon.svg" alt="" width="36" height="36" />
        <h1>Cloud-PC</h1>
        <div className="actions">
          <button type="button" className="me" onClick={() => setNaming({ title: "Your name", name: me.name, path: "me" })}><Face person={me} /><span>{me.name}</span></button>
          {me.host && state.settings && <button type="button" onClick={() => setOpen("settings")}><Gear />Settings</button>}
          {me.host && usable && !first && <>
            <button type="button" onClick={() => setOpen("take")}><FolderInput />Take over a PC</button>
            <button type="button" className="main" onClick={() => setAdding(true)}><Plus />New PC</button>
          </>}
        </div>
      </header>
      {me.host && setup && !usable && <SetupSteps setup={setup} onWake={() => void run("wake", async () => setSetup(await api<Setup>("POST", "setup/docker")))} onBuild={() => void run("build", async () => setSetup(await api<Setup>("POST", "setup")))} />}
      {usable && !roots.length && (
        <section className="empty">
          <h2>{me.host ? "One computer, everyone inside" : "This PC is gone"}</h2>
          <p>{me.host ? "Create a PC, send the link, and use it together. Everyone gets their own screen, or you share one." : "The host deleted it. Ask for a new link."}</p>
          {me.host && <div className="acts">
            <button type="button" className="main" onClick={() => setAdding(true)}><Plus />Create the first PC</button>
            <button type="button" onClick={() => setOpen("take")}>Take over a PC</button>
          </div>}
        </section>
      )}
      {roots.map((pc) => <ul key={pc.id} className="family"><Branch pc={pc} go={go} onRemove={setRemoving} onName={setNaming} onGive={setGiving} /></ul>)}
      {adding && <NewPc onClose={() => setAdding(false)} go={go} />}
      {open === "take" && <TakeOver onClose={() => setOpen("")} onDone={(id) => go(`/pc/${id}`)} />}
      {open === "settings" && state.settings && <Settings settings={state.settings} onClose={() => setOpen("")} />}
      {giving && <HandOver pc={giving} onClose={() => setGiving(null)} />}
      {naming && <Rename {...naming} onClose={() => setNaming(null)} />}
      {removing && (
        <Panel title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p>All its files and programs are deleted for everyone. This cannot be undone.{removing.parent ? " Bring the changes back first if you want to keep them." : " Save it as a file first if you want to keep it."}</p>
          <footer>
            <button type="button" onClick={() => setRemoving(null)}>Keep it</button>
            <button type="button" className="danger" disabled={busy === "delete"} onClick={() => void run("delete", () => api("DELETE", `pcs/${removing.id}`)).then((ok) => ok && setRemoving(null))}>{busy === "delete" ? "Deleting" : "Delete"}</button>
          </footer>
        </Panel>
      )}
    </main>
  );
}

interface Naming {
  title: string;
  name: string;
  path: string;
}

function Rename({ title, name: old, path, onClose }: Naming & { onClose: () => void }) {
  const [name, setName] = useState(old);
  const { busy, run } = useTask();
  return (
    <Panel title={title} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void run("name", () => api("PATCH", path, { name })).then((ok) => ok && onClose()))}>
        <label>Name<input data-first required maxLength={40} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} /></label>
        <footer><button type="submit" className="main" disabled={!!busy}>Save name</button></footer>
      </form>
    </Panel>
  );
}

function Settings({ settings, onClose }: { settings: HostSettings; onClose: () => void }) {
  const [draft, setDraft] = useState(settings);
  const { busy, run } = useTask();
  const { most } = settings;
  const slider = (name: "people" | "memoryGb" | "cpus" | "running", title: string, about: string, low: number, high: number, unit: (n: number) => string) => (
    <label className="range"><span>{title}<output>{unit(draft[name])}</output></span>
      <input type="range" min={low} max={Math.max(low, high, draft[name])} value={draft[name]} onChange={(e) => setDraft({ ...draft, [name]: Number(e.target.value) })} />
      <small>{about}</small>
    </label>
  );
  const { people, memoryGb, cpus, running, autostart } = draft;
  return (
    <Panel title="Settings" onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void run("save", () => api("PATCH", "settings", { people, memoryGb, cpus, running, autostart })).then((ok) => ok && onClose()))}>
        {slider("people", "People in one PC", "How many may work in the same PC at the same time.", 1, 8, (n) => (n === 1 ? "1 person" : `${n} people`))}
        {slider("memoryGb", "Memory for each PC", most.memoryGb ? `The most a PC may use. Docker has ${most.memoryGb} GB on this computer for all PCs together. Everyone who opens VS Code needs about 1 GB.` : "The most a PC may use.", 2, most.memoryGb || 16, (n) => `${n} GB`)}
        {slider("cpus", "Processor for each PC", most.cpus ? `This computer has ${most.cpus} cores.` : "", 1, most.cpus || 16, (n) => (n === 1 ? "1 core" : `${n} cores`))}
        {slider("running", "PCs that run at the same time", "Copies count too.", 1, 8, String)}
        {settings.canAutostart && <label className="switch"><input type="checkbox" checked={autostart} onChange={(e) => setDraft({ ...draft, autostart: e.target.checked })} /><span>Start Cloud-PC with Windows<small>It waits next to the clock, so people you allow can turn a PC on without you.</small></span></label>}
        <p className="quiet">Less memory takes effect the next time a PC is turned on. Everything else works right away.</p>
        <footer><button type="submit" className="main" disabled={!!busy}>Save settings</button></footer>
      </form>
    </Panel>
  );
}

function Branch({ pc, go, onRemove, onName, onGive }: { pc: Pc; go: (path: string) => void; onRemove: (pc: Pc) => void; onName: (naming: Naming) => void; onGive: (pc: Pc) => void }) {
  const { state, thumbs } = useLive();
  const { busy, run } = useTask();
  const me = state!.people.find((p) => p.id === state!.me)!;
  const children = state!.pcs.filter((c) => c.parent === pc.id).sort((a, b) => a.createdAt - b.createdAt);
  const here = state!.people.filter((p) => p.at?.pc === pc.id);
  const parent = state!.pcs.find((p) => p.id === pc.parent);
  const maker = state!.people.find((p) => p.id === pc.createdBy);
  const picture = pc.screens.map((s) => thumbs.get(`${pc.id}/${s.screen}`)).find(Boolean);
  const on = pc.status === "on";
  const mayChange = me.host || pc.createdBy === me.id;
  const locked = !pc.mayStart && (pc.status === "off" || pc.status === "error");
  const words = pc.given && !on ? "Handed over. You can delete it here." : locked ? "Off. Ask the host to turn it on." : { on: here.length ? "" : "On, nobody here", off: "Off", starting: "Starting", busy: pc.note, error: pc.note || "Could not start" }[pc.status];
  return (<>
    <li className={pc.parent ? "pc copy-of" : "pc"} data-status={pc.status} style={{ "--maker": maker?.color ?? "var(--line)" } as CSSProperties}>
      <button type="button" className="glass" disabled={locked} onClick={() => go(`/pc/${pc.id}`)} aria-label={`Open ${pc.name}`}>
        {picture && on ? <img src={picture} alt="" /> : pc.status === "starting" && <span className="working" />}
      </button>
      <div className="about">
        <h2>{pc.name}</h2>
        {parent && <p className="quiet">Copy of {parent.name}</p>}
        {here.length ? <p className="faces">{here.map((p) => <Face key={p.id} person={p} />)}<span>{here.map((p) => (p.id === me.id ? "You" : p.name)).join(", ")}</span></p> : <p className="quiet">{words}</p>}
        <div className="acts">
          <button type="button" className={pc.parent ? "" : "main"} disabled={locked} onClick={() => go(`/pc/${pc.id}`)}>{on ? "Open" : "Turn on"}</button>
          {pc.mayStop && on && <button type="button" className="icon" disabled={!!busy} title="Turn off" aria-label={`Turn off ${pc.name}`} onClick={() => void run("power", () => api("POST", `pcs/${pc.id}/off`))}><Power /></button>}
          {mayChange && <button type="button" className="icon" title="Rename" aria-label={`Rename ${pc.name}`} onClick={() => onName({ title: "Rename PC", name: pc.name, path: `pcs/${pc.id}` })}><Pencil /></button>}
          {me.host && <button type="button" className="icon" title="Hand over" aria-label={`Hand over ${pc.name}`} onClick={() => onGive(pc)}><Send /></button>}
          {mayChange && !children.length && <button type="button" className="icon" title="Delete" aria-label={`Delete ${pc.name}`} onClick={() => onRemove(pc)}><Trash2 /></button>}
        </div>
      </div>
    </li>
    {children.map((c) => <Branch key={c.id} pc={c} go={go} onRemove={onRemove} onName={onName} onGive={onGive} />)}
  </>);
}

function NewPc({ onClose, go }: { onClose: () => void; go: (path: string) => void }) {
  const [name, setName] = useState("");
  const { busy, run } = useTask();
  return (
    <Panel title="New PC" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault();
        void run("new", async () => go(`/pc/${(await api<{ id: string }>("POST", "pcs", { name })).id}`));
      }}>
        <label>Name<input data-first value={name} maxLength={40} placeholder="Web shop" onChange={(e) => setName(e.target.value)} /></label>
        <p className="quiet">It runs on this computer, separated from your own files and passwords.</p>
        <footer><button type="submit" className="main" disabled={!!busy}>{busy ? "Starting the PC" : "Create PC"}</button></footer>
      </form>
    </Panel>
  );
}

function SetupSteps({ setup, onBuild, onWake }: { setup: Setup; onBuild: () => void; onWake: () => void }) {
  if (setup.docker === "checking") return <p className="quiet">Checking Docker</p>;
  if (setup.docker === "starting") {
    return (
      <section className="empty">
        <h2>Starting Docker</h2>
        <p role="status"><span className="working" /> This takes up to a minute. The page continues by itself.</p>
      </section>
    );
  }
  if (setup.docker === "missing") {
    return (
      <section className="empty">
        <h2>One thing is missing</h2>
        <p>Cloud-PC needs the free program Docker Desktop. It keeps the shared PCs apart from your own files.</p>
        <ol>
          <li>Download Docker Desktop and install it. Leave all settings as they are.</li>
          <li>Restart Windows if it asks for it, and accept the terms when Docker opens. You do not need an account.</li>
          <li>Come back here. The page continues by itself.</li>
        </ol>
        <a className="button main" href="https://www.docker.com/products/docker-desktop/" target="_blank" rel="noreferrer">Get Docker Desktop</a>
      </section>
    );
  }
  if (setup.docker === "off") {
    return (
      <section className="empty">
        <h2>Docker is not running</h2>
        <p>Cloud-PC needs Docker Desktop to be open. If it shows a question, answer it there. The page continues by itself.</p>
        <button type="button" className="main" onClick={onWake}>Start Docker</button>
      </section>
    );
  }
  return (
    <section className="empty">
      <h2>{setup.image === "building" ? "Setting up Linux" : setup.image === "failed" ? "The setup did not finish" : "Set up Linux once"}</h2>
      {setup.image === "building" ? (
        <>
          <progress value={setup.progress} max={1} aria-label="Setup progress" />
          <p>{setup.step}. This happens only once and can take several minutes.</p>
        </>
      ) : setup.image === "failed" ? (
        <>
          <pre>{setup.step}</pre>
          <button type="button" className="main" onClick={onBuild}>Try again</button>
        </>
      ) : (
        <>
          <p>This downloads the Linux desktop that every PC starts from. It needs about 6 GB of space and several minutes, but only this one time.</p>
          <button type="button" className="main" onClick={onBuild}>Set up Linux</button>
        </>
      )}
    </section>
  );
}
