// Lets a person show their own computer to the others, choose who may control it and stop at any time.
import { AppWindow, ArrowLeft, Monitor, MousePointerClick, Settings, UserPlus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Pc } from "../../shared/protocol.ts";
import { Backdrop } from "./backdrop.tsx";
import { live, useLive } from "./live.ts";
import { Invite } from "./panels.tsx";
import { Panel, QualityChoice, useTask, whereIs } from "./parts.tsx";
import { PcSettings } from "./rules.tsx";
import { bridge, canShow, share, useQuality, useShare, useSound, useWaits, type Source } from "./share.ts";

const shownBy = (pc: Pc | undefined, person: string) => pc?.screens.find((screen) => screen.person === `pc-${person}`)?.own;

export function OwnPc({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const active = useShare(), shown = active?.pc === pc.id;
  return (
    <Panel title={shown ? (active.live ? "Your PC is shown" : "Waiting for somebody") : "Show your own PC"} onClose={onClose} wide={!!bridge && !shown}>
      {shown ? <Showing pc={pc} onStop={onClose} /> : <Choose pc={pc} onShown={() => !bridge && onClose()} />}
    </Panel>
  );
}

export function OwnHome({ pc, go }: { pc: Pc; go: (path: string) => void }) {
  const active = useShare(), shown = active?.pc === pc.id;
  const [open, setOpen] = useState<"" | "invite" | "rules">("");
  const close = () => setOpen("");
  return (
    <main className="home">
      <Backdrop />
      <header className="home-head">
        <button type="button" className="icon" aria-label="All PCs" title="All PCs" onClick={() => go("/")}><ArrowLeft /></button>
        <h1>{pc.name}</h1>
        <div className="actions">
          <button type="button" onClick={() => setOpen("rules")}><Settings />Settings</button>
          <button type="button" className="main" onClick={() => setOpen("invite")}><UserPlus />Invite</button>
        </div>
      </header>
      <section className="own-home">
        <h2>{shown ? (active.live ? "Your PC is shown" : "Waiting for somebody") : "What do you want to show?"}</h2>
        {shown ? <Showing pc={pc} /> : <Choose pc={pc} />}
      </section>
      {open === "invite" && <Invite pc={pc} onClose={close} />}
      {open === "rules" && <PcSettings pc={pc} onClose={close} />}
    </main>
  );
}

function OwnQuality() {
  return <QualityChoice value={useQuality()} texts={{ low: "Smaller, 30 FPS", normal: "Full HD, 30 FPS", high: "Full HD, 60 FPS" }} onChange={(quality) => void share.setQuality(quality)} />;
}

function OnlyWhenWatched() {
  const on = useWaits();
  return <label className="switch"><input type="checkbox" checked={on} onChange={(e) => share.setWaits(e.target.checked)} /><span>Only while somebody watches<small>Starts by itself when somebody with the link comes in</small></span></label>;
}

function WithSound() {
  const on = useSound();
  return <label className="switch"><input type="checkbox" checked={on} onChange={(e) => share.setSound(e.target.checked)} /><span>With sound<small>{bridge ? "Discord and other calls are left out, so nobody hears an echo" : "Switch it on in the next window too"}</small></span></label>;
}

function Choose({ pc, onShown }: { pc: Pc; onShown?: () => void }) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const { busy, run } = useTask();
  const load = useCallback(() => void bridge?.sources().then(setSources, () => setSources([])), []);
  useEffect(load, [load]);
  const show = (source?: Source) => run(source?.id ?? "show", async () => {
    try {
      await share.start(pc.id, source);
      onShown?.();
    } catch (problem) {
      if ((problem as Error).name !== "NotAllowedError") throw problem;
    }
  });
  const list = (title: string, chosen: Source[]) => chosen.length > 0 && (
    <section><h3>{title}</h3><div className="sources">
      {chosen.map((source) => <button key={source.id} type="button" disabled={!!busy} onClick={() => void show(source)}><img src={source.picture} alt="" /><span>{source.name}</span></button>)}
    </div></section>
  );
  if (!canShow()) return <p className="warn">This needs Chrome or Edge on a computer and a link that starts with https.</p>;
  if (!bridge) {
    return (<>
      <p>Others can watch. To let them control it, use the Cloud-PC app.</p>
      <OwnQuality />
      <WithSound />
      <footer><button type="button" className="main" data-first disabled={!!busy} onClick={() => void show()}><Monitor />Choose what to show</button></footer>
    </>);
  }
  return (<>
    <p>Others can watch. You decide who may control it.</p>
    <OwnQuality />
    <WithSound />
    <OnlyWhenWatched />
    {!sources && <p className="quiet"><span className="working" /> Looking for your windows</p>}
    {sources && list("Whole screen", sources.filter((source) => source.whole))}
    {sources && list("One window", sources.filter((source) => !source.whole))}
    <footer><button type="button" onClick={load}>Look again</button></footer>
  </>);
}

function Showing({ pc, onStop }: { pc: Pc; onStop?: () => void }) {
  const { state } = useLive();
  const active = useShare();
  const own = shownBy(pc, state!.me);
  const others = state!.people.filter((person) => person.id !== state!.me && !/^(ai|pc)-/.test(person.id) && person.uses.includes(pc.root) && !person.banned.includes(pc.root)).sort((a, b) => Number(b.online) - Number(a.online));
  return (<>
    <p>{active?.live ? `Everyone on ${pc.name} sees: ${active.title}` : `Nothing is recorded until somebody opens it: ${active?.title}`}</p>
    {active?.steer ? (
      <fieldset>
        <legend>Who may control it</legend>
        {others.map((person) => (
          <label key={person.id} className="switch"><input type="checkbox" checked={own?.allowed.includes(person.id) ?? false} onChange={(e) => share.allow(person.id, e.target.checked)} /><span>{person.name}<small>{whereIs(person, pc.root)}</small></span></label>
        ))}
        <p className="quiet">{others.length ? "They can open your files and programs, so only allow people you trust." : "Nobody has opened your link yet."}</p>
      </fieldset>
    ) : <p className="quiet">Others can only watch.</p>}
    <OwnQuality />
    {bridge && <WithSound />}
    {bridge && <OnlyWhenWatched />}
    <footer><button type="button" className="danger" data-first onClick={() => (share.stop(), onStop?.())}>Stop showing</button></footer>
  </>);
}

export function ShowingBar() {
  const active = useShare();
  const { state } = useLive();
  const own = shownBy(state?.pcs.find((pc) => pc.id === active?.pc), state?.me ?? ""), told = useRef<string[]>([]);
  const asking = state?.people.filter((person) => own?.asked.includes(person.id)) ?? [], ids = asking.map((person) => person.id).join();
  useEffect(() => {
    for (const person of asking) if (!told.current.includes(person.id)) bridge?.asks(person.name);
    told.current = asking.map((person) => person.id);
  }, [ids]);
  if (!active) return null;
  const names = own?.allowed.map((id) => state!.people.find((person) => person.id === id)?.name).filter(Boolean) ?? [];
  if (asking[0]) {
    const { id, name, device } = asking[0];
    return (
      <div className="showing" role="alert">
        <MousePointerClick />
        <span>{name} wants to control it<small>{[device, active.whole && "includes your files and programs"].filter(Boolean).join(", ")}</small></span>
        <button type="button" onClick={() => share.allow(id, true)}>Allow</button>
        <button type="button" onClick={() => share.allow(id, false)}>No</button>
      </div>
    );
  }
  return (
    <div className="showing" role="status">
      {active.whole ? <Monitor /> : <AppWindow />}
      <span>{active.live ? "Your PC is shown" : "Your PC waits for somebody"}{names.length > 0 && <small>{names.join(", ")} can control it</small>}</span>
      <button type="button" onClick={() => (share.stop(), live.toast("Your PC is no longer shown."))}>Stop</button>
    </div>
  );
}
