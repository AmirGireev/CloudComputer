// Lets a person show their own computer to the others, choose who may control it and stop at any time.
import { AppWindow, Monitor } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Pc } from "../../shared/protocol.ts";
import { errorText } from "./api.ts";
import { live, useLive } from "./live.ts";
import { Panel, useTask } from "./parts.tsx";
import { bridge, canShow, share, useShare, type Source } from "./share.ts";

export function OwnPc({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const active = useShare();
  return active?.pc === pc.id ? <Showing pc={pc} onClose={onClose} /> : <Choose pc={pc} onClose={onClose} />;
}

function Choose({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const { busy, run } = useTask();
  const load = useCallback(() => void bridge?.sources().then(setSources, () => setSources([])), []);
  useEffect(load, [load]);
  const show = (source?: Source) => run(source?.id ?? "show", async () => {
    try {
      await share.start(pc.id, source);
      onClose();
    } catch (problem) {
      if ((problem as Error).name !== "NotAllowedError") throw new Error(errorText(problem));
    }
  });
  const list = (title: string, chosen: Source[]) => chosen.length > 0 && (
    <section><h3>{title}</h3><div className="sources">
      {chosen.map((source) => <button key={source.id} type="button" disabled={!!busy} onClick={() => void show(source)}><img src={source.picture} alt="" /><span>{source.name}</span></button>)}
    </div></section>
  );
  return (
    <Panel title="Show your own PC" onClose={onClose} wide={!!bridge}>
      <p>Your computer becomes one more screen in the row of {pc.name}. Everyone here can watch, nobody can control it until you allow it. You can stop at any time with one click.</p>
      {!canShow() ? <p className="warn">This needs Chrome or Edge on a computer, and a secure link that starts with https.</p> : bridge ? (<>
        {!sources && <p className="quiet"><span className="working" /> Looking for your windows</p>}
        {sources && list("Your whole screen", sources.filter((source) => source.whole))}
        {sources && list("Only one window", sources.filter((source) => !source.whole))}
        <footer><button type="button" onClick={load}>Look again</button></footer>
      </>) : (<>
        <p className="quiet">Your browser asks what you want to show. Others can only watch here, because a browser cannot let anyone control your computer. That works from the Cloud-PC app.</p>
        <footer><button type="button" className="main" data-first disabled={!!busy} onClick={() => void show()}><Monitor />Choose what to show</button></footer>
      </>)}
    </Panel>
  );
}

function Showing({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const { state } = useLive();
  const active = useShare()!;
  const own = pc.screens.find((screen) => screen.person === `pc-${state!.me}`)?.own;
  const others = state!.people.filter((person) => person.id !== state!.me && !/^(ai|pc)-/.test(person.id) && (person.online || own?.allowed.includes(person.id)));
  return (
    <Panel title="Your PC is shown" onClose={onClose}>
      <p>Everyone on {pc.name} can see: {active.title}</p>
      {active.steer ? (
        <fieldset>
          <legend>Who may use your mouse and keyboard</legend>
          {others.map((person) => (
            <label key={person.id} className="switch"><input type="checkbox" checked={own?.allowed.includes(person.id) ?? false} onChange={(e) => share.allow(person.id, e.target.checked)} />{person.name}</label>
          ))}
          {!others.length && <p className="quiet">Nobody else is here right now.</p>}
          <p className="quiet">Only allow people you trust. Whoever may control your whole screen can open your files and programs.</p>
        </fieldset>
      ) : <p className="quiet">Others can only watch. Use the Cloud-PC app to let someone control it.</p>}
      <footer><button type="button" className="danger" data-first onClick={() => (share.stop(), onClose())}>Stop showing</button></footer>
    </Panel>
  );
}

export function ShowingBar() {
  const active = useShare();
  const { state } = useLive();
  if (!active) return null;
  const own = state?.pcs.find((pc) => pc.id === active.pc)?.screens.find((screen) => screen.person === `pc-${state.me}`)?.own;
  const names = own?.allowed.map((id) => state!.people.find((person) => person.id === id)?.name).filter(Boolean) ?? [];
  return (
    <div className="showing" role="status">
      {active.title === "One window" || !active.title.toLowerCase().includes("screen") ? <AppWindow /> : <Monitor />}
      <span>Your PC is shown{names.length > 0 && <small>{names.join(", ")} can control it</small>}</span>
      <button type="button" onClick={() => (share.stop(), live.toast("Your PC is no longer shown."))}>Stop</button>
    </div>
  );
}
