// Asks before files are copied to a PC, copies them and lets everyone go on working or cancel meanwhile.
import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { freeName } from "../../shared/names.ts";
import type { FileList } from "../../shared/protocol.ts";
import { api, errorText } from "./api.ts";
import { live, Watched } from "./live.ts";
import { send, type Item } from "./pack.ts";
import { Panel, sizeText } from "./parts.tsx";

const MOST = 8 * 2 ** 30;

interface Chosen {
  names: string[];
  items: Promise<Item[]>;
}

interface Job {
  id: number;
  names: string[];
  folder: string;
  about: string;
  clash: string[] | null;
  asks: boolean;
  part: number | null;
  stop: AbortController;
  answer: (both: boolean) => void;
}

const top = (path: string) => path.split("/")[0]!;
const unique = (names: string[]) => [...new Set(names)];
const nameOf = (names: string[]) => (names.length === 1 ? names[0]! : `${names.length} items`);

export function picked(files: Iterable<File>): Chosen {
  const items = [...files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
  return { names: unique(items.map((item) => top(item.path))), items: Promise.resolve(items) };
}

async function walk(entry: FileSystemEntry): Promise<Item[]> {
  const path = entry.fullPath.slice(1);
  if (entry.isFile) return [{ path, file: await new Promise<File>((done, fail) => (entry as FileSystemFileEntry).file(done, fail)) }];
  const reader = (entry as FileSystemDirectoryEntry).createReader(), inside: Promise<Item[]>[] = [];
  for (;;) {
    const part = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
    if (!part.length) return inside.length ? (await Promise.all(inside)).flat() : [{ path }];
    inside.push(...part.map(walk));
  }
}

export function dropped(data: DataTransfer): Chosen {
  const entries = [...data.items].map((item) => item.webkitGetAsEntry()).filter((entry) => entry !== null);
  return entries.length ? { names: entries.map((entry) => entry.name), items: Promise.all(entries.map(walk)).then((lists) => lists.flat()) } : picked(data.files);
}

class Uploads extends Watched {
  jobs: Job[] = [];
  private nextId = 1;
  private turn: Promise<unknown> = Promise.resolve();

  async add(pc: string, folder: string, chosen: Chosen, asks: boolean) {
    if (!chosen.names.length) return;
    const stop = new AbortController(), id = this.nextId++;
    const stopped = new Promise<never>((_, fail) => stop.signal.addEventListener("abort", () => fail(stop.signal.reason)));
    let answer: Job["answer"] = () => {};
    const answered = new Promise<boolean>((done) => (answer = done));
    this.jobs = [...this.jobs, { id, names: chosen.names, folder, about: "", clash: null, asks, part: null, stop, answer }];
    this.notify();
    try {
      const listed = api<FileList>("GET", `pcs/${pc}/files?path=${encodeURIComponent(folder)}`);
      let [items, { items: there }] = await Promise.race([Promise.all([chosen.items, listed]), stopped]);
      const size = items.reduce((sum, item) => sum + (item.file?.size ?? 0), 0), taken = new Set(there.map((item) => item.name));
      if (size > MOST) throw new Error("This is larger than 8 GB.");
      const clash = chosen.names.filter((name) => taken.has(name));
      this.change(id, { about: `${items.length} ${items.length === 1 ? "file" : "files"}, ${sizeText(size)}`, clash, asks: asks || clash.length > 0 });
      if ((asks || clash.length) && (await Promise.race([answered, stopped])) && clash.length) {
        const names = new Map(clash.map((name) => [name, freeName(name, taken)]));
        items = items.map((item) => ({ ...item, path: (names.get(top(item.path)) ?? top(item.path)) + item.path.slice(top(item.path).length) }));
      }
      this.change(id, { asks: false, part: 0 });
      const work = this.turn.then(() => send(pc, folder, items, (part) => this.change(id, { part }), stop.signal));
      this.turn = work.catch(() => {});
      await work;
      live.toast(`${nameOf(chosen.names)} copied`);
    } catch (problem) {
      if (!stop.signal.aborted) live.toast(errorText(problem), "problem");
    } finally {
      this.jobs = this.jobs.filter((job) => job.id !== id);
      this.notify();
    }
  }

  private change(id: number, next: Partial<Job>) {
    this.jobs = this.jobs.map((job) => (job.id === id ? { ...job, ...next } : job));
    this.notify();
  }

  snapshot = () => this.jobs;
}

export const uploads = new Uploads();

export function Copying() {
  const jobs = useSyncExternalStore(uploads.subscribe, uploads.snapshot);
  const [folded, setFolded] = useState(false);
  const asking = jobs.find((job) => job.asks), moving = jobs.filter((job) => job.part !== null);
  const all = moving.reduce((sum, { part }) => sum + part!, 0) / moving.length;
  return (<>
    {asking && <Question key={asking.id} job={asking} />}
    {moving.length > 0 && (
      <div className="sending" role="status" data-folded={folded}>
        <button type="button" aria-expanded={!folded} onClick={() => setFolded(!folded)}><span>Copying</span><b>{Math.floor(all * 100)}%</b>{folded ? <ChevronUp /> : <ChevronDown />}</button>
        {!folded && moving.map(({ id, names, part, stop }) => (
          <div key={id}><span>{nameOf(names)}</span><button type="button" className="small" onClick={() => stop.abort()}>Cancel</button><progress value={part!} max={1} aria-label="Progress" /></div>
        ))}
      </div>
    )}
  </>);
}

function Question({ job: { names, folder, about, clash, stop, answer } }: { job: Job }) {
  const cancel = () => stop.abort(), again = !!clash?.length, main = useRef<HTMLButtonElement>(null);
  useEffect(() => void (clash && main.current?.focus()), [clash]);
  return (
    <Panel title={`Copy ${nameOf(names)} to ${folder === "Desktop" ? "the desktop" : folder || "Home"}?`} onClose={cancel}>
      <p className="quiet" role="status">{clash ? about : <><span className="working" /> Counting files</>}</p>
      {again && <p>{clash.length === 1 ? `${clash[0]} is` : `${clash.length} of them are`} already there. Replacing cannot be undone.</p>}
      <footer>
        <button type="button" onClick={cancel}>Cancel</button>
        {again && <button type="button" onClick={() => answer(false)}>Replace</button>}
        <button type="button" className="main" ref={main} disabled={!clash} onClick={() => answer(true)}>{again ? "Keep both" : "Copy"}</button>
      </footer>
    </Panel>
  );
}
