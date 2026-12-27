// Shows all shared PCs with their branches and lets the host add new ones.
import { FolderInput, Monitor, MonitorSmartphone, Pencil, Plus, Power, Send, Settings, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { Pc, Rules, Setup } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { Backdrop } from "./backdrop.tsx";
import { andList } from "./explain.ts";
import { useLive, type State } from "./live.ts";
import { UpdateBar } from "./news.tsx";
import { HandOver, TakeOver } from "./panels.tsx";
import { Face, Panel, useTask } from "./parts.tsx";
import { AppSettings, PcSettings, RuleFields } from "./rules.tsx";
import { bridge } from "./share.ts";
import { elsewhere, joinThere, ShareTwin, StaleTwin, twinText } from "./twin.tsx";

export function Home({ go }: { go: (path: string) => void }) {
  const { state } = useLive();
  const me = state?.people.find((p) => p.id === state.me);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Pc | null>(null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [giving, setGiving] = useState<Pc | null>(null);
  const [sharing, setSharing] = useState("");
  const [ruling, setRuling] = useState<Pc | null>(null);
  const [open, setOpen] = useState<"" | "take" | "settings">("");
  const { busy, run } = useTask();

  useEffect(() => {
    if (!me?.host) return;
    let timer = 0, stopped = false;
    const check = async () => {
      const next = await api<Setup>("GET", "setup").catch(() => null);
      if (stopped) return;
      setSetup(next);
      timer = window.setTimeout(check, next?.docker === "off" || (next?.docker === "ready" && next.image === "ready") ? 15_000 : next?.docker === "checking" ? 300 : 1500);
    };
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [me?.host]);

  if (!state || !me) return <main className="home"><Backdrop /><p>Connecting</p></main>;
  const linux = !me.host || (setup?.image === "ready" && setup.docker !== "missing");
  const roots = state.pcs.filter((pc) => !pc.parent && (linux || pc.own)).sort((a, b) => Number(b.status === "on") - Number(a.status === "on") || a.createdAt - b.createdAt);
  return (
    <main className="home">
      <Backdrop />
      <header className="home-head">
        <img src="/icon.svg" alt="" width="36" height="36" />
        <h1>Cloud-PC</h1>
        <div className="actions">
          <button type="button" className="me" onClick={() => setNaming({ title: "Your name", name: me.name, path: "me" })}><Face person={me} /><span>{me.name}</span></button>
          {me.host && state.settings && <button type="button" onClick={() => setOpen("settings")}><Settings />Settings</button>}
          {me.host && (linux || bridge) && roots.length > 0 && <>
            {linux && <button type="button" onClick={() => setOpen("take")}><FolderInput />Take over a PC</button>}
            <button type="button" className="main" onClick={() => setAdding(true)}><Plus />New PC</button>
          </>}
        </div>
      </header>
      <UpdateBar />
      {me.host && setup && !linux && <SetupSteps setup={setup} onWake={() => void run("wake", async () => setSetup(await api<Setup>("POST", "setup/docker")))} onBuild={() => void run("build", async () => setSetup(await api<Setup>("POST", "setup")))} />}
      {me.host && setup && !linux && !roots.length && bridge && <button type="button" className="instead" onClick={() => setAdding(true)}><Monitor />Share this Windows PC instead</button>}
      {linux && !roots.length && (
        <section className="empty">
          <h2>{me.host ? "One computer, everyone inside" : me.banned.length ? "Not right now" : "This PC is gone"}</h2>
          <p>{me.host ? "Create a PC, send the link and use it together." : me.banned.length ? "The host does not let you in." : "Ask the host for a new link."}</p>
          {me.host && <div className="acts">
            <button type="button" className="main" onClick={() => setAdding(true)}><Plus />Create the first PC</button>
            <button type="button" onClick={() => setOpen("take")}>Take over a PC</button>
          </div>}
        </section>
      )}
      {!!roots.length && <section className="welcome"><h2>Pick a PC</h2><p>{lively(state)}</p></section>}
      {roots.map((pc) => <ul key={pc.id} className="family"><Branch pc={pc} go={go} onRemove={setRemoving} onName={setNaming} onGive={setGiving} onRules={setRuling} onShare={(pc) => setSharing(pc.id)} /></ul>)}
      {adding && <NewPc linux={linux} onClose={() => setAdding(false)} go={go} />}
      {open === "take" && <TakeOver onClose={() => setOpen("")} onDone={(id, shared) => (shared ? setOpen("") : go(`/pc/${id}`))} />}
      {open === "settings" && state.settings && <AppSettings settings={state.settings} onClose={() => setOpen("")} />}
      {ruling && <PcSettings pc={ruling} onClose={() => setRuling(null)} />}
      {roots.filter((pc) => pc.id === sharing).map((pc) => <ShareTwin key={pc.id} pc={pc} onClose={() => setSharing("")} />)}
      {giving && <HandOver pc={giving} onClose={() => setGiving(null)} />}
      {naming && <Rename {...naming} onClose={() => setNaming(null)} />}
      {removing && (
        <Panel title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p>{removing.own ? "Nobody can open it any more. Your own files stay." : "All its files and programs are gone for everyone. This cannot be undone."}</p>
          <footer>
            <button type="button" onClick={() => setRemoving(null)}>Keep it</button>
            <button type="button" className="danger" disabled={busy === "delete"} onClick={() => void run("delete", () => api("DELETE", `pcs/${removing.id}`)).then((ok) => ok && setRemoving(null))}>{busy === "delete" ? "Deleting" : "Delete"}</button>
          </footer>
        </Panel>
      )}
    </main>
  );
}

function lively({ pcs, people, me }: State) {
  const on = pcs.filter((pc) => pc.status === "on").length;
  const inside = people.filter((p) => p.at && p.id !== me && pcs.some((pc) => pc.id === p.at!.pc)).map((p) => p.name);
  if (!on) return "All are off.";
  const names = inside.length > 3 ? `${inside.length} people are` : inside.length ? `${andList(inside)} ${inside.length > 1 ? "are" : "is"}` : "";
  return `${on === 1 ? "One is" : `${on} are`} on${names ? `, and ${names} inside` : ""}.`;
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

function Branch(props: { pc: Pc; go: (path: string) => void; onRemove: (pc: Pc) => void; onName: (naming: Naming) => void; onGive: (pc: Pc) => void; onRules: (pc: Pc) => void; onShare: (pc: Pc) => void }) {
  const { pc, go, onRemove, onName, onGive, onRules, onShare } = props;
  const { state, thumbs } = useLive();
  const { busy, run } = useTask();
  const me = state!.people.find((p) => p.id === state!.me)!;
  const children = state!.pcs.filter((c) => c.parent === pc.id).sort((a, b) => a.createdAt - b.createdAt);
  const here = state!.people.filter((p) => p.at?.pc === pc.id);
  const parent = state!.pcs.find((p) => p.id === pc.parent);
  const picture = pc.screens.flatMap((s) => s.parts.map((p) => thumbs.get(`${pc.id}/${s.screen}/${p.part}`))).find(Boolean);
  const on = pc.status === "on";
  const mayChange = me.host || pc.createdBy === me.id;
  const locked = !pc.may.start && (pc.own ? !on : pc.status === "off" || pc.status === "error");
  const there = elsewhere(pc), about = twinText(pc);
  const [stale, setStale] = useState("");
  const open = () => {
    if (there) return void run("join", () => joinThere(pc));
    if (!pc.twin || on || pc.status === "starting") return go(`/pc/${pc.id}`);
    void run("open", async () => {
      try {
        await api("POST", `pcs/${pc.id}/on`, {});
      } catch (problem) {
        if (!(problem as { stale?: boolean }).stale) throw problem;
        return setStale((problem as Error).message);
      }
      go(`/pc/${pc.id}`);
    });
  };
  const words = pc.own ? (on ? (here.length ? "" : "Shown, nobody here") : "Not shown") : pc.given && !on ? "Handed over" : locked ? "Off. Ask the host to turn it on." : { on: here.length ? "" : "On, nobody here", off: there ? "" : "Off", starting: pc.note || "Starting", busy: pc.note, error: pc.note || "Could not start" }[pc.status];
  return (<>
    <li className={pc.parent ? "pc copy-of" : "pc"} data-status={pc.status}>
      <button type="button" className="glass" disabled={locked || !!busy} onClick={open} aria-label={`Open ${pc.name}`} style={{ backgroundImage: `url("${pc.wall}")` }}>
        {picture && on ? <img src={picture} alt="" /> : pc.status === "starting" && <span className="working" />}
      </button>
      <div className="about">
        <h2>{pc.name}</h2>
        {parent && <p className="quiet">Copy of {parent.name}</p>}
        {here.length ? <p className="faces">{here.map((p) => <Face key={p.id} person={p} />)}<span>{here.map((p) => (p.id === me.id ? "You" : p.name)).join(", ")}</span></p> : words && <p className="quiet">{words}</p>}
        {about && <p className="quiet" role="status">{pc.twin!.busy && <span className="working" />} {about}</p>}
        <div className="acts">
          <button type="button" className={pc.parent ? "" : "main"} disabled={locked || !!busy || (pc.twin?.first && !there)} onClick={open}>{there ? "Join" : busy === "open" ? "Turning on" : on || pc.own ? "Open" : "Turn on"}</button>
          {pc.may.stop && on && <button type="button" className="icon" disabled={!!busy} title={pc.own ? "Stop showing" : "Turn off"} aria-label={`${pc.own ? "Stop showing" : "Turn off"} ${pc.name}`} onClick={() => void run("power", () => api("POST", `pcs/${pc.id}/off`))}><Power /></button>}
          {mayChange && <button type="button" className="icon" title="Rename" aria-label={`Rename ${pc.name}`} onClick={() => onName({ title: "Rename PC", name: pc.name, path: `pcs/${pc.id}` })}><Pencil /></button>}
          {me.host && !pc.parent && <button type="button" className="icon" title="Settings" aria-label={`Settings of ${pc.name}`} onClick={() => onRules(pc)}><Settings /></button>}
          {me.host && !pc.parent && !pc.own && <button type="button" className="icon" title="On several computers" aria-label={`Use ${pc.name} on several computers`} onClick={() => onShare(pc)}><MonitorSmartphone /></button>}
          {me.host && !pc.own && <button type="button" className="icon" title="Hand over" aria-label={`Hand over ${pc.name}`} onClick={() => onGive(pc)}><Send /></button>}
          {mayChange && !children.length && <button type="button" className="icon" title="Delete" aria-label={`Delete ${pc.name}`} onClick={() => onRemove(pc)}><Trash2 /></button>}
        </div>
      </div>
    </li>
    {children.map((c) => <Branch key={c.id} {...props} pc={c} />)}
    {stale && <StaleTwin pc={pc} reason={stale} go={go} onClose={() => setStale("")} />}
  </>);
}

function NewPc({ linux, onClose, go }: { linux: boolean; onClose: () => void; go: (path: string) => void }) {
  const [name, setName] = useState("");
  const [own, setOwn] = useState(!linux);
  const [rules, setRules] = useState<Rules>(useLive().state!.settings!.fresh);
  const { busy, run } = useTask();
  return (
    <Panel title="New PC" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault();
        void run("new", async () => {
          const { id } = await api<{ id: string }>("POST", "pcs", { name, own, rules });
          onClose();
          go(`/pc/${id}`);
        });
      }}>
        {bridge && linux && (
          <div className="choice" role="radiogroup" aria-label="Kind of PC">
            <label data-chosen={!own}><input type="radio" name="kind" checked={!own} onChange={() => setOwn(false)} /><span>New Linux PC<small>Everyone gets a screen</small></span></label>
            <label data-chosen={own}><input type="radio" name="kind" checked={own} onChange={() => setOwn(true)} /><span>This Windows PC<small>Others join yours</small></span></label>
          </div>
        )}
        <label>Name<input data-first value={name} maxLength={40} placeholder={own ? "My Windows PC" : "Web shop"} onChange={(e) => setName(e.target.value)} /></label>
        <RuleFields rules={rules} own={own} onChange={setRules} />
        <footer><button type="submit" className="main" disabled={!!busy}>Create PC</button></footer>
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
        <p role="status"><span className="working" /> This takes up to a minute.</p>
      </section>
    );
  }
  if (setup.docker === "missing") {
    return (
      <section className="empty">
        <h2>One thing is missing</h2>
        <p>Linux PCs need the free program Docker Desktop.</p>
        <ol>
          <li>Download and install it with the settings it suggests.</li>
          <li>Open it and accept the terms. You do not need an account.</li>
          <li>Come back here.</li>
        </ol>
        <a className="button main" href="https://www.docker.com/products/docker-desktop/" target="_blank" rel="noreferrer">Get Docker Desktop</a>
      </section>
    );
  }
  if (setup.docker === "off") {
    return (
      <section className="empty">
        <h2>Linux PCs need Docker</h2>
        <p>If Docker asks something, answer it there.</p>
        <button type="button" className="main" onClick={onWake}>Start Docker</button>
      </section>
    );
  }
  if (setup.image === "building") {
    return (
      <section className="empty">
        <h2>Setting up Linux</h2>
        <progress value={setup.progress} max={1} aria-label="Setup progress" />
        <p>{setup.step}. This takes several minutes, but only once.</p>
      </section>
    );
  }
  const failed = setup.image === "failed";
  return (
    <section className="empty">
      <h2>{failed ? "The setup did not finish" : "Set up Linux once"}</h2>
      {failed ? <pre>{setup.step}</pre> : <p>This downloads about 7 GB and takes several minutes.</p>}
      <button type="button" className="main" onClick={onBuild}>{failed ? "Try again" : "Set up Linux"}</button>
    </section>
  );
}
