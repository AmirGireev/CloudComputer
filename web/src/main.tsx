// Starts the page and decides which view belongs to the address.
import "@fontsource-variable/atkinson-hyperlegible-next";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, errorText } from "./api.ts";
import { Home } from "./home.tsx";
import { Join } from "./join.tsx";
import { live } from "./live.ts";
import { Toasts } from "./parts.tsx";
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
  if (problem) return <main className="join"><h1>Host not reachable</h1><p>{problem}</p><button type="button" className="main" onClick={() => location.reload()}>Try again</button></main>;
  if (known === null) return null;
  if (area === "join") {
    return <Join token={value} known={known} onJoined={(pc) => {
      live.start();
      setKnown(true);
      history.replaceState(null, "", `/pc/${pc}`);
      setPath(`/pc/${pc}`);
    }} />;
  }
  if (!known) return <main className="join"><img src="/icon.svg" alt="" width="56" height="56" /><h1>Cloud-PC</h1><p>Open the invitation link you were sent. If this is your own computer, use the host link shown where Cloud-PC was started.</p></main>;
  return area === "pc" && value ? <Workspace id={value} go={go} /> : <Home go={go} />;
}

createRoot(document.getElementById("root")!).render(<><App /><Toasts /></>);
