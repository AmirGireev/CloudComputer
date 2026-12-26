// Shows one screen alone in its own window, for example on another monitor.
import { Maximize } from "lucide-react";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { useLive } from "./live.ts";
import { Stage } from "./stage.tsx";
import { useUploads, type Item } from "./uploads.tsx";

const nothing = () => {};

export function OwnWindow({ id, who, part }: { id: string; who: string; part: number }) {
  const { state } = useLive();
  const [lost, setLost] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [full, setFull] = useState(false);
  const uploads = useUploads(id);
  const onFiles = useCallback((items: Item[]) => void uploads.start("Desktop", items), [uploads.start]);
  const pc = state?.pcs.find((p) => p.id === id), mine = who === "me";
  const screen = pc?.screens.find((s) => (mine ? s.person === state!.me : s.screen === Number(who)));
  const owner = state?.people.find((p) => p.id === (mine ? state.me : screen?.person));
  const several = (screen?.parts.length ?? 0) > 1 ? ` ${screen!.parts.findIndex((p) => p.part === part) + 1}` : "";
  const name = `${mine ? "Your screen" : `${owner?.name ?? "Someone"}'s screen`}${several}`;
  useEffect(() => {
    const check = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", check);
    return () => document.removeEventListener("fullscreenchange", check);
  }, []);
  useEffect(() => void (document.title = pc ? `${name} on ${pc.name}` : "Cloud-PC"), [pc?.name, name]);
  if (!state) return <main className="home"><p className="quiet">Connecting to the host</p></main>;
  return (
    <div className="workspace alone" data-full={full} style={{ "--owner": owner?.color ?? "var(--line)" } as CSSProperties}>
      <div className="frame">
        <div className="tab">
          <strong>{pc?.name ?? "Cloud-PC"}</strong>
          <span>{name}{screen?.parts.find((p) => p.part === part)?.watchOnly && !mine ? ", watching only" : ""}</span>
          <button type="button" className="small" onClick={() => void document.documentElement.requestFullscreen()}><Maximize />Full screen</button>
        </div>
        {lost ? (
          <div className="stage"><div className="veil solid">
            <p>{lost}</p>
            <button type="button" className="main" onClick={() => (setLost(""), setAttempt(attempt + 1))}>Try again</button>
          </div></div>
        ) : <Stage key={attempt} target={{ pc: id, screen: mine ? null : Number(who), part }} volume={0} typing={false} onTyping={nothing} onAt={nothing} onLost={setLost} onFiles={onFiles} />}
      </div>
      {uploads.dialog}
    </div>
  );
}
