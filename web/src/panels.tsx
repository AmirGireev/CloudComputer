// Holds the windows for inviting, files, programs, branching and merging.
import { ArrowUp, Check, Copy, Download, File as FileIcon, Folder, RefreshCw, Save, Upload, UserMinus } from "lucide-react";
import qrcode from "qrcode-generator";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FileList, MergeChoice, MergeFile, MergePlan, MergeResult, Pc } from "../../shared/protocol.ts";
import { api, errorText, upload } from "./api.ts";
import { live, useLive } from "./live.ts";
import { Face, Panel, sizeText, useTask } from "./parts.tsx";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Code({ text }: { text: string }) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  const dots = Array.from({ length: size * size }, (_, i) => (code.isDark(Math.floor(i / size), i % size) ? `M${i % size} ${Math.floor(i / size)}h1v1h-1z` : "")).join("");
  return <svg className="code" role="img" aria-label="Code to open the link with a phone camera" viewBox={`-3 -3 ${size + 6} ${size + 6}`} shapeRendering="crispEdges"><path d={dots} /></svg>;
}

export function Invite({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const { state } = useLive();
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const { busy, run } = useTask();
  const box = useRef<HTMLInputElement>(null);
  const sharing = state!.sharing;
  const others = state!.people.filter((p) => p.id !== state!.me && (!p.host || p.online) && (p.online || !p.host));
  const token = state!.invites[pc.root];

  useEffect(() => {
    void run("load", async () => setLink((await api<{ link: string }>("GET", `pcs/${pc.id}/link`)).link));
  }, [pc.id, token, sharing?.home, sharing?.internet]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      box.current!.select();
      document.execCommand("copy");
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  const share = (change: object) => void run("share", () => api("POST", "share", change));
  const reach = sharing?.internet === "on" ? "Works from anywhere." : sharing?.home ? "Works for devices in your home network." : sharing ? "Works only on this computer until you open it below." : "";

  return (
    <Panel title="Invite people" onClose={onClose}>
      <div className="copy">
        <input ref={box} readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.target.select()} />
        <button type="button" className="main" onClick={() => void copy()}>{copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy link"}</button>
      </div>
      <div className="reach">
        {link && !link.includes("//localhost") && <Code text={link} />}
        <p className="quiet">{reach} Everyone with this link can use this PC and all its branches.</p>
      </div>
      {sharing && (
        <fieldset>
          <legend>Who can reach it</legend>
          <label className="switch"><input type="checkbox" checked={sharing.home} disabled={busy === "share"} onChange={(e) => share({ home: e.target.checked })} /><span>My home network<small>Phones and computers on the same Wi-Fi. Windows may ask for permission.</small></span></label>
          <label className="switch"><input type="checkbox" checked={sharing.internet !== "off"} disabled={busy === "share"} onChange={(e) => share({ internet: e.target.checked })} /><span>The internet<small>{sharing.internet === "starting" ? "Getting a link" : "Anyone who has the link can join from anywhere. It is a temporary link through Cloudflare and changes every time you turn this on."}</small></span></label>
          {sharing.problem && <p className="warn">{sharing.problem}</p>}
        </fieldset>
      )}
      {others.length > 0 && (
        <ul className="rows">
          {others.map((p) => (
            <li key={p.id}><Face person={p} /><span>{p.name}<small>{p.online ? "Here now" : "Not here"}</small></span>
              {sharing && !p.host && <button type="button" onClick={() => void run("remove", () => api("DELETE", `people/${p.id}`))}><UserMinus />Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {sharing && <footer><button type="button" onClick={() => void run("renew", () => api("POST", `pcs/${pc.root}/link`)).then((ok) => ok && live.toast("The old link no longer works"))}><RefreshCw />Replace link</button></footer>}
    </Panel>
  );
}

export function Files({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const [list, setList] = useState<FileList | null>(null);
  const [path, setPath] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    try {
      setList(await api<FileList>("GET", `pcs/${pc.id}/files?path=${encodeURIComponent(path)}`));
      setProblem("");
    } catch (e) {
      setProblem(errorText(e));
    }
  }, [pc.id, path]);
  useEffect(() => void load(), [load]);

  const inside = (name: string) => (path ? `${path}/${name}` : name);
  const send = async (files: File[]) => {
    try {
      for (const [index, file] of files.entries()) await upload(`pcs/${pc.id}/file?path=${encodeURIComponent(inside(file.name))}`, file, (part) => setProgress((index + part) / files.length));
      live.toast(`Uploaded ${count(files.length, "file")}`);
    } catch (e) {
      live.toast(errorText(e), "problem");
    }
    setProgress(null);
    void load();
  };
  const link = (name: string, folder: boolean) => `/api/pcs/${pc.id}/file?path=${encodeURIComponent(inside(name))}${folder ? "&folder=1" : ""}`;

  return (
    <Panel title={`Files on ${pc.name}`} onClose={onClose}>
      <div className="bar">
        <button type="button" disabled={!path} onClick={() => setPath(path.split("/").slice(0, -1).join("/"))}><ArrowUp />Up</button>
        <span className="path">{path || "Home"}</span>
        <button type="button" className="main" onClick={() => input.current!.click()}><Upload />Upload</button>
        <input ref={input} type="file" multiple hidden onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void send(files);
        }} />
      </div>
      {progress !== null && <progress value={progress} max={1} aria-label="Upload progress" />}
      {problem && <p className="warn">{problem}</p>}
      {list && !list.items.length && <p className="quiet">This folder is empty.</p>}
      <ul className="rows files">
        {list?.items.map((item) => (
          <li key={item.name}>
            {item.folder
              ? <button type="button" className="name" onClick={() => setPath(inside(item.name))}><Folder />{item.name}</button>
              : <span className="name"><FileIcon />{item.name}<small>{sizeText(item.size)}</small></span>}
            <a className="button icon" href={link(item.name, item.folder)} download aria-label={`Download ${item.name}`}><Download /></a>
          </li>
        ))}
      </ul>
      <footer>
        <a className="button" href={`/api/pcs/${pc.id}/save`} download><Save />Save the whole PC as a file</a>
      </footer>
      <p className="quiet">The saved file holds all files and the list of programs. Open it with Cloud-PC on another computer to continue there. Browser logins are left out.</p>
    </Panel>
  );
}

const PROGRAMS: [string, string, string[]][] = [
  ["LibreOffice", "Documents, spreadsheets and slides", ["libreoffice-writer", "libreoffice-calc", "libreoffice-impress", "libreoffice-gtk3"]],
  ["GIMP", "Edit photos", ["gimp"]],
  ["Inkscape", "Draw logos and vector graphics", ["inkscape"]],
  ["VLC", "Play videos and music", ["vlc"]],
  ["Audacity", "Record and edit sound", ["audacity"]],
  ["Thonny", "Learn and write Python", ["thonny"]],
  ["Geany", "Write code in many languages", ["geany"]],
  ["Node.js", "Run JavaScript projects", ["nodejs", "npm"]],
  ["SuperTux", "Jump and run game", ["supertux"]],
];

export function Programs({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const [installed, setInstalled] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const { busy, run } = useTask();
  const load = useCallback(() => api<string[]>("GET", `pcs/${pc.id}/programs`).then(setInstalled, () => {}), [pc.id]);
  useEffect(() => void load(), [load]);
  const install = (name: string, packages: string[]) => run(name, async () => {
    const { failed } = await api<{ failed: string[] }>("POST", `pcs/${pc.id}/programs`, { packages });
    await load();
    if (failed.length) throw new Error(`Could not install ${failed.join(", ")}. Check the name.`);
    live.toast(`${name} is installed on ${pc.name}`);
  });
  return (
    <Panel title={`Add programs to ${pc.name}`} onClose={onClose}>
      <ul className="rows">
        {PROGRAMS.map(([name, about, packages]) => {
          const done = packages.every((p) => installed.includes(p));
          return (
            <li key={name}><span>{name}<small>{about}</small></span>
              <button type="button" disabled={done || !!busy} onClick={() => void install(name, packages)}>{done ? "Installed" : busy === name ? "Installing" : "Install"}</button>
            </li>
          );
        })}
      </ul>
      <form className="copy" onSubmit={(e) => (e.preventDefault(), void install(other.trim(), other.trim().split(/\s+/)).then((ok) => ok && setOther("")))}>
        <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Other Debian package, for example blender" aria-label="Other Debian package" />
        <button type="submit" disabled={!other.trim() || !!busy}>{busy && busy === other.trim() ? "Installing" : "Install"}</button>
      </form>
      <p className="quiet">You can also download and install programs yourself inside the PC. It is Linux, so Windows programs do not run.</p>
    </Panel>
  );
}

export function NewBranch({ pc, onClose, onDone }: { pc: Pc; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState("");
  const { busy, run } = useTask();
  return (
    <Panel title={`Branch off from ${pc.name}`} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void run("branch", async () => onDone((await api<{ id: string }>("POST", `pcs/${pc.id}/branch`, { name })).id)))}>
        <p>You get a copy of this PC with all files and programs. Try anything there, nobody else is affected. Later you can merge it back.</p>
        <label>Name<input data-first value={name} maxLength={40} placeholder="Try a new layout" onChange={(e) => setName(e.target.value)} /></label>
        <p className="quiet">Open windows are not copied, so save your work first.</p>
        <footer><button type="submit" className="main" disabled={!!busy}>{busy ? "Copying the PC" : "Branch off"}</button></footer>
      </form>
    </Panel>
  );
}

const ACTIONS: Record<MergeFile["action"], string> = { add: "New", change: "Changed", merge: "Both changed it, combined", delete: "Deleted", conflict: "Both changed it" };
const short = (path: string) => path.replace(/^\/home\/pc\//, "");

export function MergeBranch({ pc, parent, onClose, onDone }: { pc: Pc; parent: Pc; onClose: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<MergePlan | null>(null);
  const [problem, setProblem] = useState("");
  const [choices, setChoices] = useState<Record<string, MergeChoice>>({});
  const { busy, run } = useTask();
  const compare = useCallback(() => {
    setPlan(null);
    setProblem("");
    api<MergePlan>("GET", `pcs/${pc.id}/merge`).then(setPlan, (e) => setProblem(errorText(e)));
  }, [pc.id]);
  useEffect(compare, [compare]);

  const conflicts = plan?.files.filter((f) => f.action === "conflict") ?? [];
  const clear = plan?.files.filter((f) => f.action !== "conflict") ?? [];
  const open = conflicts.filter((f) => !choices[f.path]).length;
  const nothing = plan && !plan.files.length && !plan.programs.length;
  const merge = () => run("merge", async () => {
    const { counts, skipped, installed, failed } = await api<MergeResult>("POST", `pcs/${pc.id}/merge`, { id: plan!.id, choices });
    const files = Object.values(counts).reduce((a, b) => a + b, 0);
    live.toast(`Merged ${count(files, "file")}${installed.length ? ` and ${count(installed.length, "package")}` : ""} into ${parent.name}`);
    if (failed.length) live.toast(`Could not install in ${parent.name}: ${failed.join(", ")}`, "problem");
    if (skipped.length) live.toast(`Could not merge ${skipped.map(short).join(", ")}`, "problem");
    onDone();
  });

  return (
    <Panel title={`Merge ${pc.name} into ${parent.name}`} onClose={onClose} wide>
      {!plan && !problem && <p className="quiet" role="status"><span className="working" /> Comparing both PCs</p>}
      {problem && <p className="warn">{problem}</p>}
      {nothing && <p>Both PCs have the same files and programs. There is nothing to merge.</p>}
      {conflicts.map((file) => (
        <fieldset key={file.path} className="conflict">
          <legend>{short(file.path)}</legend>
          <div className="sides">
            {([["ours", parent.name, file.ours, file.oursGone], ["theirs", pc.name, file.theirs, file.theirsGone]] as const).map(([side, name, text, gone]) => (
              <label key={side} data-chosen={choices[file.path] === side}>
                <span><input type="radio" name={file.path} checked={choices[file.path] === side} onChange={() => setChoices({ ...choices, [file.path]: side })} />Use the one from {name}</span>
                <pre>{gone ? "Deleted here" : text ?? "No preview for this kind of file"}</pre>
              </label>
            ))}
          </div>
          {!file.oursGone && !file.theirsGone && <label className="both"><input type="radio" name={file.path} checked={choices[file.path] === "both"} onChange={() => setChoices({ ...choices, [file.path]: "both" })} />Keep both, side by side</label>}
        </fieldset>
      ))}
      {clear.length > 0 && (
        <details open={clear.length <= 12}>
          <summary>{count(clear.length, "file")} without problems</summary>
          <ul className="rows compact">{clear.map((f) => <li key={f.path}><span>{short(f.path)}</span><small>{ACTIONS[f.action]}</small></li>)}</ul>
        </details>
      )}
      {!!plan?.programs.length && (
        <details open={plan.programs.length <= 8}>
          <summary>{count(plan.programs.length, "package")} to install in {parent.name}</summary>
          <p className="quiet">{plan.programs.join(", ")}</p>
        </details>
      )}
      <footer>
        <button type="button" onClick={compare} disabled={!plan || !!busy}><RefreshCw />Compare again</button>
        <button type="button" className="main" disabled={!plan || !!nothing || open > 0 || !!busy} onClick={() => void merge()}>{busy ? "Merging" : open ? `Choose ${count(open, "file")} first` : `Merge into ${parent.name}`}</button>
      </footer>
    </Panel>
  );
}
