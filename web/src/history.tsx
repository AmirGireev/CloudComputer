// Shows the saved moments of a PC and brings the PC back to one of them.
import { History as HistoryIcon, Save } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Pc, Saved, SavedChanges } from "../../shared/protocol.ts";
import { api, errorText } from "./api.ts";
import { live } from "./live.ts";
import { Panel, useTask } from "./parts.tsx";

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const short = (path: string) => path.replace(/^\/home\/pc\//, "");

const dayOf = (at: number) => {
  const today = new Date().setHours(0, 0, 0, 0), day = new Date(at).setHours(0, 0, 0, 0);
  return day === today ? "Today" : Math.round((today - day) / 86_400_000) === 1 ? "Yesterday" : date.format(at);
};

const about = (save: Saved) => {
  if (save.count === undefined) return "The first saved moment";
  const files = save.count ? `${count(save.count, "file")} changed: ${save.names!.join(", ")}${save.count > save.names!.length ? " and more" : ""}` : "";
  const programs = save.packages ? (save.added?.length ? `Installed ${save.added.join(", ")}` : `${count(save.packages, "package")} changed`) : "";
  return [files, programs].filter(Boolean).join(". ") || "No files changed";
};

export async function goBack(pc: Pc, save: { id: string; at: number }) {
  const { failed, programs } = await api<{ failed: string[]; programs: string[] }>("POST", `pcs/${pc.id}/saves/${save.id}`, { label: clock.format(save.at) });
  live.toast(`${pc.name} is back at ${clock.format(save.at)}. You can undo this in History.`);
  if (failed.length) live.toast(`These files could not be brought back: ${failed.map(short).join(", ")}`, "problem");
  if (programs.length) live.toast(`These programs stayed as they are: ${programs.join(", ")}`, "problem");
}

export function History({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const [saves, setSaves] = useState<Saved[] | null>(null);
  const [chosen, setChosen] = useState<Saved | null>(null);
  const [changes, setChanges] = useState<SavedChanges | null>(null);
  const [problem, setProblem] = useState("");
  const [name, setName] = useState("");
  const { busy, run } = useTask();
  const load = useCallback(() => api<Saved[]>("GET", `pcs/${pc.id}/saves`).then((list) => setSaves(list.reverse()), (e) => setProblem(errorText(e))), [pc.id]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!chosen) return;
    let gone = false;
    setChanges(null);
    api<SavedChanges>("GET", `pcs/${pc.id}/saves/${chosen.id}`).then((found) => !gone && setChanges(found), (e) => !gone && setProblem(errorText(e)));
    return () => void (gone = true);
  }, [chosen, pc.id]);

  const days = Map.groupBy(saves ?? [], (save) => dayOf(save.at));
  const same = changes && !changes.count && !changes.removes.length && !changes.installs.length;
  return (
    <Panel title="History" onClose={onClose} wide>
      <p>{pc.name} saves itself every 5 minutes when something changed. Choose a moment to go back to. Going back can be undone, because the current state is saved first.</p>
      <form className="copy" onSubmit={(e) => (e.preventDefault(), void run("save", async () => {
        await api("POST", `pcs/${pc.id}/saves`, { label: name.trim() || "Saved by hand" });
        setName("");
        await load();
      }))}>
        <input value={name} maxLength={40} placeholder="Name this moment, for example Before the exam" aria-label="Name for this moment" onChange={(e) => setName(e.target.value)} />
        <button type="submit" disabled={!!busy}><Save />{busy === "save" ? "Saving" : "Save now"}</button>
      </form>
      {problem && <p className="warn">{problem}</p>}
      {!saves && !problem && <p className="quiet" role="status"><span className="working" /> Looking for changes</p>}
      <div className="moments">
        <div className="moment-list">
          {[...days].map(([day, list]) => (
            <section key={day}>
              <h3>{day}</h3>
              {list.map((save) => (
                <button key={save.id} type="button" className="moment" aria-pressed={chosen?.id === save.id} onClick={() => setChosen(save)}>
                  <b>{clock.format(save.at)}</b><span>{save.label && <strong>{save.label}</strong>}<small>{about(save)}</small></span>
                </button>
              ))}
            </section>
          ))}
        </div>
        {chosen && (
          <div className="moment-view" key={chosen.id}>
            <img src={`/api/pcs/${pc.id}/saves/${chosen.id}/picture`} alt={`The screen at ${clock.format(chosen.at)}`} onError={(e) => (e.currentTarget.hidden = true)} />
            {!changes ? <p className="quiet" role="status"><span className="working" /> Comparing with now</p> : same ? <p>Nothing has changed since then.</p> : (<>
              {changes.count > 0 && <details open={changes.count <= 8}><summary>{count(changes.count, "file")} will change</summary>
                <ul className="rows compact">{changes.files.map((file) => <li key={file.path}><span>{short(file.path)}</span><small>{file.how}</small></li>)}</ul>
              </details>}
              {changes.removes.length > 0 && <p>Removes {changes.removes.length > 6 ? count(changes.removes.length, "package") : changes.removes.join(", ")}.</p>}
              {changes.installs.length > 0 && <p>Installs {changes.installs.length > 6 ? count(changes.installs.length, "package") : changes.installs.join(", ")} again.</p>}
              <p className="quiet">This is for everyone on {pc.name}. Save open work first.</p>
            </>)}
            <button type="button" className="main" disabled={!changes || !!same || !!busy} onClick={() => void run("back", async () => {
              await goBack(pc, chosen);
              onClose();
            })}><HistoryIcon />{busy === "back" ? "Going back" : `Go back to ${clock.format(chosen.at)}`}</button>
          </div>
        )}
      </div>
    </Panel>
  );
}
