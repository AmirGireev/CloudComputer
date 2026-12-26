// Puts a PC on the computers of friends too and shows how far both are in step.
import { MonitorX } from "lucide-react";
import { useState } from "react";
import type { Pc } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { CopyLink } from "./panels.tsx";
import { Panel, useTask } from "./parts.tsx";

const names = (list: string[]) => new Intl.ListFormat("en").format(list);
const whenText = (at: number) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const elsewhere = (pc: Pc) => (pc.status === "on" || pc.status === "starting" ? undefined : pc.twin?.others.find((other) => other.on));

export function twinText(pc: Pc) {
  const twin = pc.twin;
  if (!twin) return "";
  if (twin.busy) return twin.busy;
  const all = names(twin.others.map((other) => other.name)), there = twin.others.find((other) => other.on), away = twin.others.filter((other) => !other.online);
  if (twin.first) return away.length ? `Waiting for ${names(away.map((other) => other.name))}. The copy to this computer is not finished yet.` : "Copying to this computer";
  if (there && pc.status === "on") return `Also on at ${there.name}. Changes from both are put together.`;
  if (there) return `On at ${there.name} right now`;
  if (!twin.others.length) return "";
  return away.length ? `Also at ${all}. Last matched ${whenText(twin.at)}.` : `Also at ${all}, both have the same state`;
}

export async function joinThere(pc: Pc) {
  const { port, twin } = await api<{ port: number; twin: string }>("POST", `pcs/${pc.id}/twin/join`);
  location.assign(`http://${location.hostname}:${port}/twin/${twin}?home=${location.port}`);
}

export function ShareTwin({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const [code, setCode] = useState("");
  const { busy, run } = useTask();
  const twin = pc.twin, others = twin?.others ?? [];
  return (
    <Panel title={`${pc.name} on several computers`} onClose={onClose}>
      <p>A friend gets this PC on their own computer too and can start it there, even when your computer is off. You keep it as well.</p>
      {code ? <>
        <CopyLink link={code} label="Code for your friend" />
        <ol className="quiet">
          <li>Send the code to your friend. They need Cloud-PC on their computer.</li>
          <li>They choose "Take over a PC" there and paste the code.</li>
          <li>Leave Cloud-PC open on both computers until everything is copied.</li>
        </ol>
        <p className="quiet">The code works once and for two days, as long as Cloud-PC stays open here.</p>
      </> : (!twin || twin.mine) && <footer><button type="button" className={others.length ? "" : "main"} disabled={!!busy} onClick={() => void run("code", async () => setCode((await api<{ code: string }>("POST", `pcs/${pc.id}/twin`)).code))}>{busy === "code" ? "Making the code" : others.length ? "Add another friend" : "Make a code"}</button></footer>}
      {others.length > 0 && (
        <ul className="rows">
          {others.map((other) => (
            <li key={other.key}><span>{other.name}<small>{other.on ? "It is on there now" : other.online ? "Connected" : "Not connected"}</small></span>
              {twin!.mine && <button type="button" disabled={!!busy} onClick={() => void run("remove", () => api("DELETE", `pcs/${pc.id}/twin/${other.key}`))}><MonitorX />Take back</button>}
            </li>
          ))}
        </ul>
      )}
      {twin?.problem && <p>The last transfer did not finish and is tried again: {twin.problem}</p>}
      {!!twin?.beside.length && <div className="quiet"><p>Changed on both computers, so both versions were kept:</p><ul>{twin.beside.map((path) => <li key={path}>{path.replace("/home/pc/", "")}</li>)}</ul></div>}
      <p className="quiet">It runs on one computer at a time. Whoever comes second joins there. While both computers are on, changes are sent directly between them, encrypted. Copies and browser logins stay where they are. If you take it back, your friend keeps what they already have.</p>
    </Panel>
  );
}

export function StaleTwin({ pc, reason, go, onClose }: { pc: Pc; reason: string; go: (path: string) => void; onClose: () => void }) {
  const { busy, run } = useTask();
  return (
    <Panel title="Your state may be old" onClose={onClose}>
      <p>{reason}</p>
      <p>Your state is from {whenText(pc.twin?.at ?? 0)}.</p>
      <p className="quiet">You can wait until the other computer is on. Or work in a copy and bring it back later. If you turn it on anyway and both of you change the same file, both versions are kept.</p>
      <footer>
        <button type="button" disabled={!!busy} onClick={() => void run("on", async () => (await api("POST", `pcs/${pc.id}/on`, { anyway: true }), go(`/pc/${pc.id}`)))}>{busy === "on" ? "Turning on" : "Turn on anyway"}</button>
        <button type="button" className="main" disabled={!!busy} onClick={() => void run("copy", async () => go(`/pc/${(await api<{ id: string }>("POST", `pcs/${pc.id}/branch`, {})).id}`))}>{busy === "copy" ? "Making a copy" : "Work in a copy"}</button>
      </footer>
    </Panel>
  );
}
