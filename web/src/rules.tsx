// Holds the settings of the app and the settings of a single PC.
import { UserMinus } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { HostSettings, Pc, Person, Rules } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { live, useLive } from "./live.ts";
import { useNews } from "./news.tsx";
import { Face, Panel, QualityChoice, useTask } from "./parts.tsx";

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

function Switch({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return <label className="switch"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>;
}

const some = (one: string, many: string) => (n: number) => (n ? `${n} ${n === 1 ? one : many}` : "None");

export function RuleFields({ rules, own, onChange }: { rules: Rules; own: boolean; onChange: (rules: Rules) => void }) {
  const { most, card } = useLive().state!.settings!;
  const set = <K extends keyof Rules>(name: K) => (value: Rules[K]) => onChange({ ...rules, [name]: value });
  return (<>
    <Slider title="People at the same time" value={rules.people} low={1} high={8} unit={some("person", "people")} onChange={set("people")} />
    {!own && (<>
      <Slider title="Screens for each guest" about={rules.screens ? undefined : "Guests only join the screens of others."} value={rules.screens} low={0} high={4} unit={some("screen", "screens")} onChange={set("screens")} />
      <Slider title="Copies" value={rules.copies} low={0} high={8} unit={some("copy", "copies")} onChange={set("copies")} />
      <Slider title="Memory" about={most.memoryGb ? `All PCs share ${most.memoryGb} GB.` : undefined} value={rules.memoryGb} low={2} high={most.memoryGb || 16} unit={(n) => `${n} GB`} onChange={set("memoryGb")} />
      <Slider title="Processor" value={rules.cpus} low={1} high={most.cpus || 16} unit={some("core", "cores")} onChange={set("cpus")} />
      <QualityChoice value={rules.quality} texts={{ low: "Smaller, 30 FPS", normal: "Up to 60 FPS", high: "Sharper, up to 60 FPS" }} onChange={set("quality")} />
      {card.name && (
        <fieldset>
          <legend>{card.name}</legend>
          <Switch on={rules.card} onChange={set("card")}>Use it for games and 3D</Switch>
          {card.picture && <Switch on={rules.cardPicture} onChange={set("cardPicture")}>Use it to send the picture</Switch>}
        </fieldset>
      )}
    </>)}
    <fieldset>
      <legend>Guests may</legend>
      {!own && <Switch on={rules.programs} onChange={set("programs")}>Add programs</Switch>}
      <Switch on={rules.invite} onChange={set("invite")}>Invite others</Switch>
      {!own && <Switch on={rules.start} onChange={set("start")}>Turn the PC on</Switch>}
    </fieldset>
  </>);
}

export function PcSettings({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const { state } = useLive();
  const root = state!.pcs.find((p) => p.id === pc.root) ?? pc;
  const guests = state!.people.filter((p) => !p.host && !/^(ai|pc)-/.test(p.id) && p.uses.includes(root.id));
  const [draft, setDraft] = useState<Rules>(root.rules);
  const [starts, setStarts] = useState(() => guests.filter((p) => p.starts.includes(root.id)).map((p) => p.id));
  const [leaving, setLeaving] = useState("");
  const [restart, setRestart] = useState(false);
  const { busy, run } = useTask();
  const remove = (person: Person) => run("remove", () => api("DELETE", `pcs/${root.id}/people/${person.id}`)).then((ok) => {
    setLeaving("");
    if (ok) live.toast(`${person.name} was removed. The old invitation link no longer works.`);
  });
  const save = () => {
    const { card, cardPicture, memoryGb } = root.rules, on = state!.pcs.some((p) => p.root === root.id && p.status === "on" && !p.own);
    const waits = on && (draft.card !== card || draft.cardPicture !== cardPicture || draft.memoryGb < memoryGb);
    void run("save", () => api("PATCH", `pcs/${root.id}/rules`, { ...draft, starts })).then((ok) => ok && (waits ? setRestart(true) : onClose()));
  };
  if (restart) {
    return (
      <Panel key="restart" title="Restart now?" onClose={onClose}>
        <p>{root.name} has to restart for this to work. Save open work first.</p>
        <footer>
          <button type="button" onClick={onClose}>Later</button>
          <button type="button" className="main" data-first onClick={() => (onClose(), void run("restart", () => api("POST", `pcs/${root.id}/restart`)))}>Restart now</button>
        </footer>
      </Panel>
    );
  }
  return (
    <Panel title={`Settings of ${root.name}`} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), save())}>
        <RuleFields rules={draft} own={root.own} onChange={setDraft} />
        {guests.length > 0 && (
          <fieldset>
            <legend>People</legend>
            <ul className="rows compact">
              {guests.map((p) => (
                <li key={p.id}><Face person={p} /><span>{p.name}<small>{p.online ? "Here now" : "Not here"}</small></span>
                  {leaving === p.id ? (<>
                    <button type="button" onClick={() => setLeaving("")}>Keep</button>
                    <button type="button" className="danger" disabled={!!busy} onClick={() => void remove(p)}>Remove</button>
                  </>) : (<>
                    {!root.own && !draft.start && <label className="switch"><input type="checkbox" checked={starts.includes(p.id)} onChange={(e) => setStarts(e.target.checked ? [...starts, p.id] : starts.filter((id) => id !== p.id))} />May turn it on</label>}
                    <button type="button" className="icon" title="Remove" aria-label={`Remove ${p.name}`} onClick={() => setLeaving(p.id)}><UserMinus /></button>
                  </>)}
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <footer><button type="submit" className="main" disabled={!!busy}>Save settings</button></footer>
      </form>
    </Panel>
  );
}

export function AppSettings({ settings, onClose }: { settings: HostSettings; onClose: () => void }) {
  const [running, setRunning] = useState(settings.running);
  const [autostart, setAutostart] = useState(settings.autostart);
  const news = useNews();
  const { busy, run } = useTask();
  return (
    <Panel title="Settings" onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void run("save", () => api("PATCH", "settings", { running, autostart })).then((ok) => ok && onClose()))}>
        <Slider title="PCs that run at the same time" about="Copies count too." value={running} low={1} high={8} onChange={setRunning} />
        {settings.canAutostart && <Switch on={autostart} onChange={setAutostart}>Start Cloud-PC with Windows</Switch>}
        {news && <p className="quiet">Version {news.current}</p>}
        <footer><button type="submit" className="main" disabled={!!busy}>Save settings</button></footer>
      </form>
    </Panel>
  );
}
