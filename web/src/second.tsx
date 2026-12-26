// Shows a person's second screen in its own window for another monitor.
import { Maximize } from "lucide-react";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { useLive } from "./live.ts";
import { Stage } from "./stage.tsx";
import { useUploads, type Item } from "./uploads.tsx";

const nothing = () => {};

export function Second({ id }: { id: string }) {
  const { state } = useLive();
  const [lost, setLost] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [full, setFull] = useState(false);
  const uploads = useUploads(id);
  const onFiles = useCallback((items: Item[]) => void uploads.start("Desktop", items), [uploads.start]);
  const pc = state?.pcs.find((p) => p.id === id);
  const me = state?.people.find((p) => p.id === state.me);
  useEffect(() => {
    const check = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", check);
    return () => document.removeEventListener("fullscreenchange", check);
  }, []);
  useEffect(() => void (document.title = pc ? `${pc.name}, screen 2` : "Screen 2"), [pc?.name]);
  if (!state || !me) return <main className="home"><p className="quiet">Connecting to the host</p></main>;
  return (
    <div className="workspace second" data-full={full} style={{ "--owner": me.color } as CSSProperties}>
      <div className="frame">
        <div className="tab">
          <strong>{pc?.name ?? "Screen 2"}</strong>
          <span>Your second screen. Drag this window to your other monitor.</span>
          <button type="button" className="small" onClick={() => void document.documentElement.requestFullscreen()}><Maximize />Full screen</button>
        </div>
        {lost ? (
          <div className="stage"><div className="veil solid">
            <p>{lost}</p>
            <button type="button" className="main" onClick={() => (setLost(""), setAttempt(attempt + 1))}>Open it again</button>
          </div></div>
        ) : <Stage key={attempt} target={{ pc: id, screen: null, second: true }} volume={0} typing={false} onTyping={nothing} onAt={nothing} onLost={setLost} onFiles={onFiles} />}
      </div>
      {uploads.dialog}
    </div>
  );
}
