// Shows all shared PCs with their branches and lets the host add new ones.
import { FolderOpen, Pencil, Plus, Power, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Pc, Setup } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { live, useLive } from "./live.ts";
import { Face, Panel, useTask } from "./parts.tsx";

export function Home({ go }: { go: (path: string) => void }) {
  const { state } = useLive();
  const me = state?.people.find((p) => p.id === state.me);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Pc | null>(null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const file = useRef<HTMLInputElement>(null);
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
  const roots = state.pcs.filter((pc) => !pc.parent).sort((a, b) => a.createdAt - b.createdAt);
  const usable = !me.host || (setup?.docker === "ready" && setup.image === "ready");

  const open = (chosen: File) => run("open", async () => {
    const { id, failed } = await api<{ id: string; failed: string[] }>("POST", "pcs/open", chosen);
    if (failed.length) live.toast(`Could not install again: ${failed.join(", ")}`, "problem");
    go(`/pc/${id}`);
  });

  return (
    <main className="home">
      <header className="home-head">
        <img src="/icon.svg" alt="" width="44" height="44" />
        <h1>Cloud-PC</h1>
        <div className="actions">
          <button type="button" className="me" onClick={() => setNaming({ title: "Your name", name: me.name, path: "me" })}><Face person={me} />{me.name}</button>
          {me.host && usable && <>
            <button type="button" disabled={!!busy} onClick={() => file.current!.click()}><FolderOpen />{busy === "open" ? "Opening the file" : "Open saved PC"}</button>
            <button type="button" className="main" onClick={() => setAdding(true)}><Plus />New PC</button>
            <input ref={file} type="file" accept=".cloudpc" hidden onChange={(e) => e.target.files?.[0] && void open(e.target.files[0]).then(() => (file.current!.value = ""))} />
          </>}
        </div>
      </header>
      {me.host && setup && !usable && <SetupSteps setup={setup} onBuild={() => void run("build", async () => setSetup(await api<Setup>("POST", "setup")))} />}
      {usable && !roots.length && (
        <section className="empty">
          <h2>{me.host ? "One computer, everyone inside" : "This PC is gone"}</h2>
          <p>{me.host ? "Create a PC, send the link, and work in it together. Everyone gets their own screen on the same machine." : "The host deleted it. Ask for a new link."}</p>
          {me.host && <button type="button" className="main" onClick={() => setAdding(true)}><Plus />Create the first PC</button>}
        </section>
      )}
      {roots.map((pc) => <ul key={pc.id} className="tree"><Branch pc={pc} go={go} onRemove={setRemoving} onName={setNaming} /></ul>)}
      {adding && <NewPc onClose={() => setAdding(false)} go={go} />}
      {naming && <Rename {...naming} onClose={() => setNaming(null)} />}
      {removing && (
        <Panel title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p>All its files and programs are deleted for everyone. This cannot be undone.{removing.parent ? " Merge it first if you want to keep the work." : " Save it as a file first if you want to keep it."}</p>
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

function Branch({ pc, go, onRemove, onName }: { pc: Pc; go: (path: string) => void; onRemove: (pc: Pc) => void; onName: (naming: Naming) => void }) {
  const { state, thumbs } = useLive();
  const { busy, run } = useTask();
  const me = state!.people.find((p) => p.id === state!.me)!;
  const children = state!.pcs.filter((c) => c.parent === pc.id).sort((a, b) => a.createdAt - b.createdAt);
  const here = state!.people.filter((p) => p.at?.pc === pc.id);
  const maker = state!.people.find((p) => p.id === pc.createdBy);
  const picture = pc.screens.map((s) => thumbs.get(`${pc.id}/${s.screen}`)).find(Boolean);
  const on = pc.status === "on";
  const mayChange = me.host || pc.createdBy === me.id;
  const words = { on: here.length ? "" : "On, nobody here", off: "Off", starting: "Starting", busy: pc.note, error: pc.note || "Could not start" }[pc.status];
  return (
    <li style={{ "--maker": maker?.color ?? "var(--line)" } as CSSProperties}>
      <article className="monitor" data-status={pc.status}>
        <button type="button" className="glass" onClick={() => go(`/pc/${pc.id}`)} aria-label={`Open ${pc.name}`}>
          {picture && on ? <img src={picture} alt="" /> : <span>{on ? "Open" : pc.status === "starting" ? <span className="working" /> : "Turn on and open"}</span>}
        </button>
        <div className="chin">
          <div>
            <h2>{pc.name}</h2>
            <p>{here.length ? here.map((p) => <Face key={p.id} person={p} />) : words}</p>
          </div>
          {mayChange && <button type="button" className="icon" aria-label={`Rename ${pc.name}`} onClick={() => onName({ title: "Rename PC", name: pc.name, path: `pcs/${pc.id}` })}><Pencil /></button>}
          {mayChange && !children.length && <button type="button" className="icon" aria-label={`Delete ${pc.name}`} onClick={() => onRemove(pc)}><Trash2 /></button>}
          {mayChange && (
            <button type="button" className="icon power" aria-pressed={on} disabled={!!busy || pc.status === "starting" || pc.status === "busy"} aria-label={on ? `Turn off ${pc.name}` : `Turn on ${pc.name}`}
              onClick={() => void run("power", () => api("POST", `pcs/${pc.id}/${on ? "off" : "on"}`))}><Power /></button>
          )}
        </div>
      </article>
      {children.length > 0 && <ul>{children.map((c) => <Branch key={c.id} pc={c} go={go} onRemove={onRemove} onName={onName} />)}</ul>}
    </li>
  );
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
        <label>Name<input data-first value={name} maxLength={40} placeholder="Group project" onChange={(e) => setName(e.target.value)} /></label>
        <p className="quiet">It runs on this computer, separated from your own files and passwords.</p>
        <footer><button type="submit" className="main" disabled={!!busy}>{busy ? "Starting the PC" : "Create PC"}</button></footer>
      </form>
    </Panel>
  );
}

function SetupSteps({ setup, onBuild }: { setup: Setup; onBuild: () => void }) {
  if (setup.docker === "checking") return <p className="quiet">Checking Docker</p>;
  if (setup.docker !== "ready") {
    return (
      <section className="empty">
        <h2>{setup.docker === "missing" ? "Install Docker Desktop first" : "Start Docker Desktop"}</h2>
        <p>{setup.docker === "missing" ? "Cloud-PC uses Docker to keep the shared PC apart from your own. Install it from docker.com, then come back here." : "Docker is installed but not running. Start it, this page continues by itself."}</p>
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
          <p>This downloads the Linux desktop that every PC starts from. It needs about 2 GB of space and several minutes, but only this one time.</p>
          <button type="button" className="main" onClick={onBuild}>Set up Linux</button>
        </>
      )}
    </section>
  );
}
