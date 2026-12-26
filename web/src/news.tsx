// Tells the person at the Windows app that a newer version exists and installs it with one click.
import { Download } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Watched } from "./live.ts";
import { bridge, type News } from "./share.ts";

class Newest extends Watched {
  news: News | null = null;

  constructor() {
    super();
    void bridge?.news().then((news) => this.set(news));
    bridge?.onNews((news) => this.set(news));
  }

  private set(news: News | null) {
    this.news = news;
    this.notify();
  }

  snapshot = () => this.news;
}

const newest = new Newest();
export const useNews = () => useSyncExternalStore(newest.subscribe, newest.snapshot);

export function UpdateBar() {
  const update = useNews()?.update;
  if (!update) return null;
  const { version, state, progress } = update;
  return (
    <section className="update" role="status">
      <p>{state === "loading" ? `Downloading version ${version}` : state === "failed" ? "The update could not be downloaded." : `Version ${version} is here`}<small>Cloud-PC closes for a moment and opens again.</small></p>
      {state === "loading" ? <progress value={progress} max={100} aria-label="Download progress" /> : <button type="button" className="main" onClick={() => bridge!.update()}><Download />{state === "failed" ? "Try again" : "Update"}</button>}
    </section>
  );
}
