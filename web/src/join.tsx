// Welcomes a guest who opened an invitation link.
import { useEffect, useState } from "react";
import { api, errorText } from "./api.ts";
import { Scene, useTask } from "./parts.tsx";

export function Join({ token, known, onJoined }: { token: string; known: boolean; onJoined: (pc: string) => void }) {
  const [pc, setPc] = useState("");
  const [problem, setProblem] = useState("");
  const [name, setName] = useState("");
  const { busy, run } = useTask();
  const join = () => run("join", async () => onJoined((await api<{ pc: string }>("POST", "join", { token, name })).pc));

  useEffect(() => {
    api<{ name: string }>("GET", `invite/${encodeURIComponent(token)}`).then((found) => setPc(found.name), (e) => setProblem(errorText(e)));
  }, [token]);

  return (
    <Scene>
      {problem ? <><h1>Link not valid</h1><p>{problem}</p></> : pc && (
        <form onSubmit={(e) => (e.preventDefault(), void join())}>
          <h1>Join {pc}</h1>
          <p>You see the screen of the host first and can add your own there. Nothing is installed on your device.</p>
          {!known && <label>Your name<input autoFocus required maxLength={40} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} /></label>}
          <button type="submit" className="main" disabled={!!busy}>{busy ? "Joining" : "Join"}</button>
        </form>
      )}
    </Scene>
  );
}
