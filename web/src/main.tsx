// Starts the page and decides which view belongs to the address.
import "@fontsource-variable/inter";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, errorText } from "./api.ts";
import { Home } from "./home.tsx";
import { Join } from "./join.tsx";
import { live } from "./live.ts";
import { ShowingBar } from "./ownpc.tsx";
import { Scene, Toasts } from "./parts.tsx";
import "./styles.css";
import { OwnWindow } from "./window.tsx";
import { Workspace } from "./workspace.tsx";

const home = new URLSearchParams(location.search).get("home");
if (home && /^\d{2,5}$/.test(home)) {
  sessionStorage.setItem("home", home);
  history.replaceState(null, "", location.pathname);
}

function App() {
  const [path, setPath] = useState(location.pathname);
  const [known, setKnown] = useState<boolean | null>(null);
  const [problem, setProblem] = useState("");
  const go = useCallback((next: string) => {
    const back = sessionStorage.getItem("home");
    if (next === "/" && back) return location.assign(`http://${location.hostname}:${back}/`);
    if (next !== location.pathname) history.pushState(null, "", next);
    setPath(next);
  }, []);
  useEffect(() => {
    const back = () => setPath(location.pathname);
    addEventListener("popstate", back);
    api("GET", "me").then(() => (live.start(), setKnown(true)), (e) => (e.status === 401 ? setKnown(false) : setProblem(errorText(e))));
    return () => removeEventListener("popstate", back);
  }, []);

  const [, area, value = "", who = "me", part = "0"] = path.split("/");
  if (problem) return <Scene><h1>Host not reachable</h1><p>{problem}</p><button type="button" className="main" onClick={() => (sessionStorage.getItem("home") ? go("/") : location.reload())}>{sessionStorage.getItem("home") ? "Back to all PCs" : "Try again"}</button></Scene>;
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
  if (area === "screen" && value) return <OwnWindow id={value} who={who} part={Number(part)} />;
  return area === "pc" && value ? <Workspace id={value} go={go} /> : <Home go={go} />;
}

for (const type of ["dragover", "drop"] as const) {
  addEventListener(type, (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
  });
}
createRoot(document.getElementById("root")!).render(<><App /><ShowingBar /><Toasts /></>);
