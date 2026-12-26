// Holds the settings of the app and the settings of a single PC.
import { UserMinus } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { HostSettings, Pc, Person, Rules } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { live, useLive } from "./live.ts";
import { Face, Panel, useTask } from "./parts.tsx";

interface SliderProps {
  title: string;
  about?: string;
  value: number;
  low: number;
  high: number;
  unit?: (n: number) => string;
  onChange: (value: number) => void;
}

function Slider({ title, about, value, low, high, unit = String, onChange }: SliderProps) {
  return (
    <label className="range"><span>{title}<output>{unit(value)}</output></span>
      <input type="range" min={low} max={Math.max(low, high, value)} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {about && <small>{about}</small>}
    </label>
  );
}

function Switch({ on, onChange, about, children }: { on: boolean; onChange: (on: boolean) => void; about?: string; children: ReactNode }) {
  return <label className="switch"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{children}{about && <small>{about}</small>}</span></label>;
}

const some = (one: string, many: string) => (n: number) => `${n} ${n === 1 ? one : many}`;

export function PcSettings({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const { state } = useLive();
  const root = state!.pcs.find((p) => p.id === pc.root) ?? pc, most = state!.settings?.most, card = state!.settings?.card;
  const guests = state!.people.filter((p) => !p.host && !/^(ai|pc)-/.test(p.id) && p.uses.includes(root.id));
  const [draft, setDraft] = useState<Rules>(root.rules);
  const [starts, setStarts] = useState(() => guests.filter((p) => p.starts.includes(root.id)).map((p) => p.id));
  const [leaving, setLeaving] = useState("");
  const { busy, run } = useTask();
  const remove = (person: Person) => run("remove", () => api("DELETE", `pcs/${root.id}/people/${person.id}`)).then((ok) => {
    setLeaving("");
    if (ok) live.toast(`${person.name} was removed from ${root.name}. Its old invitation link no longer works.`);
  });
  const set = <K extends keyof Rules>(name: K) => (value: Rules[K]) => setDraft({ ...draft, [name]: value });
  const save = () => run("save", () => api("PATCH", `pcs/${root.id}/rules`, { ...draft, starts })).then((ok) => ok && onClose());
  return (
    <Panel title={`Settings of ${root.name}`} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void save())}>
        <Slider title="People at the same time" value={draft.people} low={1} high={8} unit={some("person", "people")} onChange={set("people")} />
        <Slider title="Screens for each person" value={draft.screens} low={1} high={4} unit={some("screen", "screens")} onChange={set("screens")} />
        <Slider title="Memory" about={most?.memoryGb ? `Docker has ${most.memoryGb} GB on this computer for all PCs together. Everyone who opens VS Code needs about 1 GB.` : undefined} value={draft.memoryGb} low={2} high={most?.memoryGb || 16} unit={(n) => `${n} GB`} onChange={set("memoryGb")} />
        <Slider title="Processor" about={most?.cpus ? `This computer has ${most.cpus} cores.` : undefined} value={draft.cpus} low={1} high={most?.cpus || 16} unit={some("core", "cores")} onChange={set("cpus")} />
        {card?.name && (
          <fieldset>
            <legend>Graphics card</legend>
            <Switch on={draft.card} onChange={set("card")} about={`Games and web pages with 3D run much smoother. This computer has an ${card.name}.`}>Use graphics card</Switch>
            {card.picture && <Switch on={draft.cardPicture} onChange={set("cardPicture")} about="Takes work off the processor, so more screens stay smooth. Needs about 100 MB more memory.">Send the picture with the graphics card</Switch>}
            <p className="quiet">Takes effect the next time the PC is turned on. The first time takes a few minutes if there is a lot on it.</p>
          </fieldset>
        )}
        <fieldset>
          <legend>What guests may do</legend>
          <Switch on={draft.copy} onChange={set("copy")}>Make copies and bring them back</Switch>
          <Switch on={draft.programs} onChange={set("programs")} about="Hides the program list. The terminal inside the PC can still install programs.">Add programs</Switch>
          <Switch on={draft.invite} onChange={set("invite")}>Invite others</Switch>
          <Switch on={draft.start} onChange={set("start")} about="They can work here without you, as long as this computer and Cloud-PC are running.">Turn the PC on</Switch>
        </fieldset>
        {!draft.start && guests.length > 0 && (
          <fieldset>
            <legend>Only these people may turn it on</legend>
            <ul className="rows compact">
              {guests.map((p) => <li key={p.id}><Face person={p} /><span>{p.name}</span><input type="checkbox" aria-label={`${p.name} may turn it on`} checked={starts.includes(p.id)} onChange={(e) => setStarts(e.target.checked ? [...starts, p.id] : starts.filter((id) => id !== p.id))} /></li>)}
            </ul>
          </fieldset>
        )}
        <fieldset>
          <legend>People in this PC</legend>
          {guests.length ? (
            <ul className="rows compact">
              {guests.map((p) => (
                <li key={p.id}><Face person={p} /><span>{p.name}<small>{leaving === p.id ? "Loses access now. Everyone else keeps it." : p.online ? "Here now" : "Not here"}</small></span>
                  {leaving === p.id ? (<>
                    <button type="button" onClick={() => setLeaving("")}>Keep</button>
                    <button type="button" className="danger" disabled={!!busy} onClick={() => void remove(p)}>Remove</button>
                  </>) : <button type="button" onClick={() => setLeaving(p.id)}><UserMinus />Remove</button>}
                </li>
              ))}
            </ul>
          ) : <p className="quiet">Nobody else has joined yet. Invite people from inside the PC.</p>}
        </fieldset>
        <p className="quiet">This also applies to its copies. Less memory takes effect the next time the PC is turned on, everything else right away.</p>
        <footer><button type="submit" className="main" disabled={!!busy}>Save settings</button></footer>
      </form>
    </Panel>
  );
}

export function AppSettings({ settings, onClose }: { settings: HostSettings; onClose: () => void }) {
  const [running, setRunning] = useState(settings.running);
  const [autostart, setAutostart] = useState(settings.autostart);
  const { busy, run } = useTask();
  return (
    <Panel title="Settings" onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void run("save", () => api("PATCH", "settings", { running, autostart })).then((ok) => ok && onClose()))}>
        <Slider title="PCs that run at the same time" about="Copies count too." value={running} low={1} high={8} onChange={setRunning} />
        {settings.canAutostart && <Switch on={autostart} onChange={setAutostart} about="It waits next to the clock, so people you allow can turn a PC on without you.">Start Cloud-PC with Windows</Switch>}
        <p className="quiet">People, screens, memory and permissions are set for each PC on its own.</p>
        <footer><button type="submit" className="main" disabled={!!busy}>Save settings</button></footer>
      </form>
    </Panel>
  );
}
