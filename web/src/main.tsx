// Starts the page and decides which view belongs to the address.
import "@fontsource-variable/inter";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, errorText } from "./api.ts";
import { Home } from "./home.tsx";
import { Join } from "./join.tsx";
import { live } from "./live.ts";
import { Scene, Toasts } from "./parts.tsx";
import { Second } from "./second.tsx";
import "./styles.css";
import { Workspace } from "./workspace.tsx";

function App() {
  const [path, setPath] = useState(location.pathname);
  const [known, setKnown] = useState<boolean | null>(null);
  const [problem, setProblem] = useState("");
  const go = useCallback((next: string) => {
    if (next !== location.pathname) history.pushState(null, "", next);
    setPath(next);
  }, []);
  useEffect(() => {
    const back = () => setPath(location.pathname);
    addEventListener("popstate", back);
    api("GET", "me").then(() => (live.start(), setKnown(true)), (e) => (e.status === 401 ? setKnown(false) : setProblem(errorText(e))));
    return () => removeEventListener("popstate", back);
  }, []);

  const [, area, value = ""] = path.split("/");
  if (problem) return <Scene><h1>Host not reachable</h1><p>{problem}</p><button type="button" className="main" onClick={() => location.reload()}>Try again</button></Scene>;
  if (known === null) return null;
  if (area === "join") {
    return <Join token={value} known={known} onJoined={(pc) => {
      live.start();
      setKnown(true);
      history.replaceState(null, "", `/pc/${pc}`);
      setPath(`/pc/${pc}`);
    }} />;
  }
  if (area === "give") return <Scene><h1>A PC is waiting for you</h1><p>Copy the address of this page. Then open Cloud-PC on your own computer, choose "Take over a PC" and paste it there.</p></Scene>;
  if (!known) return <Scene><h1>Cloud-PC</h1><p>Open the invitation link you were sent. If this is your own computer, start the Cloud-PC app.</p></Scene>;
  if (area === "second" && value) return <Second id={value} />;
  return area === "pc" && value ? <Workspace id={value} go={go} /> : <Home go={go} />;
}

createRoot(document.getElementById("root")!).render(<><App /><Toasts /></>);
