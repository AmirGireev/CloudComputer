// Holds the windows for inviting, handing over, files, programs and copies.
import { ArrowUp, Check, Copy, Download, File as FileIcon, Folder, FolderOpen, FolderUp, RefreshCw, Save, Upload, UserMinus } from "lucide-react";
import qrcode from "qrcode-generator";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FileList, Pc, Sharing } from "../../shared/protocol.ts";
import { api, errorText } from "./api.ts";
import { fileLink } from "./carry.ts";
import { live, useLive } from "./live.ts";
import { Face, Panel, sizeText, useTask } from "./parts.tsx";
import { picked, useUploads } from "./uploads.tsx";

function Code({ text }: { text: string }) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  const dots = Array.from({ length: size * size }, (_, i) => (code.isDark(Math.floor(i / size), i % size) ? `M${i % size} ${Math.floor(i / size)}h1v1h-1z` : "")).join("");
  return <svg className="code" role="img" aria-label="Code to open the link with a phone camera" viewBox={`-3 -3 ${size + 6} ${size + 6}`} shapeRendering="crispEdges"><path d={dots} /></svg>;
}

export function CopyLink({ link, label }: { link: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLInputElement>(null);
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
  return (
    <div className="copy">
      <input ref={box} readOnly value={link} aria-label={label} onFocus={(e) => e.target.select()} />
      <button type="button" className="main" disabled={!link} onClick={() => void copy()}>{copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy link"}</button>
    </div>
  );
}

function Reach({ sharing }: { sharing: Sharing }) {
  const { busy, run } = useTask();
  const share = (change: object) => void run("share", () => api("POST", "share", change));
  return (
    <fieldset>
      <legend>Who can reach it</legend>
      <label className="switch"><input type="checkbox" checked={sharing.home} disabled={busy === "share"} onChange={(e) => share({ home: e.target.checked })} /><span>My home network<small>Phones and computers on the same Wi-Fi. Windows may ask for permission.</small></span></label>
      <label className="switch"><input type="checkbox" checked={sharing.internet !== "off"} disabled={busy === "share"} onChange={(e) => share({ internet: e.target.checked })} /><span>The internet<small>{sharing.internet === "starting" ? "Getting a link" : "Anyone who has the link can join from anywhere. It is a temporary link through Cloudflare and changes every time you turn this on."}</small></span></label>
      {sharing.problem && <p className="warn">{sharing.problem}</p>}
    </fieldset>
  );
}

export function Invite({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const { state } = useLive();
  const [link, setLink] = useState("");
  const { run } = useTask();
  const sharing = state!.sharing;
  const others = state!.people.filter((p) => p.id !== state!.me && (!p.host || p.online) && (p.online || !p.host));
  const token = state!.invites[pc.root];

  useEffect(() => {
    void run("load", async () => setLink((await api<{ link: string }>("GET", `pcs/${pc.id}/link`)).link));
  }, [pc.id, token, sharing?.home, sharing?.internet]);

  const reach = sharing?.internet === "on" ? "Works from anywhere." : sharing?.home ? "Works for devices in your home network." : sharing ? "Works only on this computer until you open it below." : "";

  return (
    <Panel title="Invite people" onClose={onClose}>
      <CopyLink link={link} label="Invitation link" />
      <div className="reach">
        {link && !link.includes("//localhost") && <Code text={link} />}
        <p className="quiet">{reach} Everyone with this link can use this PC and all its copies.</p>
      </div>
      {sharing && <Reach sharing={sharing} />}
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

export function HandOver({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const { state } = useLive();
  const [link, setLink] = useState("");
  const { run } = useTask();
  const sharing = state!.sharing!;
  const open = sharing.home || sharing.internet === "on";
  useEffect(() => {
    if (open) void run("give", async () => setLink((await api<{ link: string }>("POST", `pcs/${pc.id}/give`)).link));
    else setLink("");
  }, [pc.id, open, sharing.home, sharing.internet]);
  return (
    <Panel title={`Hand over ${pc.name}`} onClose={onClose}>
      <p>Someone else can take this PC over with all its files and programs. From then on it runs on their computer and needs nothing from yours.</p>
      <Reach sharing={sharing} />
      {open && <CopyLink link={link} label="Handover link" />}
      <ol className="quiet">
        <li>Send the link to that person. They need Cloud-PC on their computer.</li>
        <li>They choose "Take over a PC" there and paste the link.</li>
        <li>Your PC turns off when everything has arrived. It stays here until you delete it.</li>
      </ol>
      <p className="quiet">The link works once and for two hours. Leave Cloud-PC open until then. Browser logins are not handed over, and everyone needs a new invitation.</p>
    </Panel>
  );
}

export function TakeOver({ onClose, onDone }: { onClose: () => void; onDone: (id: string, shared: boolean) => void }) {
  const [link, setLink] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const { busy, run } = useTask();
  const take = (name: string, path: string, body: object) => run(name, async () => {
    const { id, failed } = await api<{ id: string; failed: string[] }>("POST", path, body);
    if (failed.length) live.toast(`Could not install again: ${failed.join(", ")}`, "problem");
    onDone(id, link.trim().startsWith("cloud-pc-"));
  });
  return (
    <Panel title="Take over a PC" onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void take("link", "pcs/take", { link }))}>
        <label>Link or code from the other person<input data-first required value={link} placeholder="https:// or cloud-pc-" onChange={(e) => setLink(e.target.value)} /></label>
        <footer><button type="submit" className="main" disabled={!!busy || !link.trim()}>{busy === "link" ? "Connecting" : "Take it over"}</button></footer>
      </form>
      {busy && <p className="quiet" role="status"><span className="working" /> This takes a few minutes, depending on how much is on the PC. Leave this window open.</p>}
      <fieldset>
        <legend>Or open a saved PC</legend>
        <button type="button" disabled={!!busy} onClick={() => file.current!.click()}><FolderOpen />{busy === "file" ? "Opening the file" : "Choose a .cloudpc file"}</button>
        <input ref={file} type="file" accept=".cloudpc" hidden onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = "";
          if (chosen) void take("file", "pcs/open", chosen);
        }} />
      </fieldset>
    </Panel>
  );
}

export function Files({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const [list, setList] = useState<FileList | null>(null);
  const [path, setPath] = useState("");
  const [problem, setProblem] = useState("");
  const input = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null);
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
  const { start, progress, dialog } = useUploads(pc.id);
  const send = (files: HTMLInputElement) => {
    const items = picked(files.files ?? []);
    files.value = "";
    if (items.length) void start(path, items).then(load);
  };
  const link = (name: string, folder: boolean) => fileLink(pc.id, inside(name), folder);
  const drag = (e: React.DragEvent, name: string, folder: boolean) => {
    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData("DownloadURL", `application/octet-stream:${name}${folder ? ".tar.gz" : ""}:${location.origin}${link(name, folder)}`);
  };

  return (
    <Panel title={`Files on ${pc.name}`} onClose={onClose}>
      <div className="bar">
        <button type="button" disabled={!path} onClick={() => setPath(path.split("/").slice(0, -1).join("/"))}><ArrowUp />Up</button>
        <span className="path">{path || "Home"}</span>
        <button type="button" onClick={() => folder.current!.click()}><FolderUp />Upload folder</button>
        <button type="button" className="main" onClick={() => input.current!.click()}><Upload />Upload files</button>
        <input ref={input} type="file" multiple hidden onChange={(e) => send(e.target)} />
        <input ref={folder} type="file" webkitdirectory="" hidden onChange={(e) => send(e.target)} />
      </div>
      {progress !== null && <progress value={progress} max={1} aria-label="Upload progress" />}
      {problem && <p className="warn">{problem}</p>}
      {list && !list.items.length && <p className="quiet">This folder is empty.</p>}
      <ul className="rows files">
        {list?.items.map((item) => (
          <li key={item.name} draggable onDragStart={(e) => drag(e, item.name, item.folder)}>
            {item.folder
              ? <button type="button" className="name" onClick={() => setPath(inside(item.name))}><Folder />{item.name}</button>
              : <span className="name"><FileIcon />{item.name}<small>{sizeText(item.size)}</small></span>}
            <a className="button icon" href={link(item.name, item.folder)} download aria-label={`Download ${item.name}`} draggable={false}><Download /></a>
          </li>
        ))}
      </ul>
      <footer>
        <a className="button" href={`/api/pcs/${pc.id}/save`} download><Save />Save the whole PC as a file</a>
      </footer>
      <p className="quiet">You can also drag files from here, or straight from the desktop of the PC, out to your own computer.</p>
      <p className="quiet">The saved file holds all files and the list of programs. Open it with Cloud-PC on another computer to continue there. Browser logins are left out.</p>
      {dialog}
    </Panel>
  );
}

export function NewBranch({ pc, onClose, onDone }: { pc: Pc; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState("");
  const { busy, run } = useTask();
  return (
    <Panel title={`Try something in a copy of ${pc.name}`} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void run("branch", async () => onDone((await api<{ id: string }>("POST", `pcs/${pc.id}/branch`, { name })).id)))}>
        <p>The copy has all files and programs. Change anything there, the original stays as it is. If you like the result, bring it back. If not, delete the copy.</p>
        <label>Name<input data-first value={name} maxLength={40} placeholder="Try a new layout" onChange={(e) => setName(e.target.value)} /></label>
        <p className="quiet">Save your work first, open windows are not copied. Everyone in here pauses until the copy is made.</p>
        <footer><button type="submit" className="main" disabled={!!busy}>{busy ? "Copying the PC" : "Make the copy"}</button></footer>
      </form>
    </Panel>
  );
}
