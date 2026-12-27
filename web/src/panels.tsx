// Holds the windows for inviting, handing over, files and copies.
import { ArrowUp, Check, Copy, Download, File as FileIcon, Folder, FolderOpen, FolderUp, RefreshCw, Save, Upload, UserMinus } from "lucide-react";
import qrcode from "qrcode-generator";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FileList, Pc, Sharing } from "../../shared/protocol.ts";
import { api, errorText } from "./api.ts";
import { fileLink } from "./carry.ts";
import { live, useLive } from "./live.ts";
import { Face, Panel, sizeText, useTask } from "./parts.tsx";
import { picked, uploads } from "./uploads.tsx";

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
      <input ref={box} readOnly value={link} placeholder="Getting a link" aria-label={label} onFocus={(e) => e.target.select()} />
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
      <label className="switch"><input type="checkbox" checked={sharing.home} disabled={busy === "share"} onChange={(e) => share({ home: e.target.checked })} /><span>My home network<small>Devices on the same Wi-Fi</small></span></label>
      <label className="switch"><input type="checkbox" checked={sharing.internet !== "off"} disabled={busy === "share"} onChange={(e) => share({ internet: e.target.checked })} /><span>The internet<small>{sharing.internet === "starting" ? "Getting a link" : sharing.internet === "off" ? "Anyone with the link" : sharing.fixed ? "The link always stays the same" : "This link changes the next time"}</small></span></label>
      {sharing.problem && <p className="warn">{sharing.problem}</p>}
    </fieldset>
  );
}

export function Invite({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const { state } = useLive();
  const [link, setLink] = useState("");
  const { run } = useTask();
  const sharing = state!.sharing;
  const others = state!.people.filter((p) => p.id !== state!.me && !/^(ai|pc)-/.test(p.id) && (p.online || !p.host));
  const token = state!.invites[pc.root];

  useEffect(() => {
    let old = false;
    setLink("");
    if (sharing?.internet !== "starting") {
      void run("load", async () => {
        const { link } = await api<{ link: string }>("GET", `pcs/${pc.id}/link`);
        if (!old) setLink(link);
      });
    }
    return () => void (old = true);
  }, [pc.id, token, sharing?.home, sharing?.internet, sharing?.fixed]);

  const reach = sharing?.internet === "starting" ? "The link appears here in a few seconds." : sharing?.internet === "on" ? "Works from anywhere." : sharing?.home ? "Works in your home network." : sharing ? "Works only on this computer until you open it below." : "";

  return (
    <Panel title="Invite people" onClose={onClose}>
      <CopyLink link={link} label="Invitation link" />
      <div className="reach">
        {link && !link.includes("//localhost") && <Code text={link} />}
        <p className="quiet">{reach} Everyone with the link can join.</p>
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
      {sharing && <footer><button type="button" onClick={() => void run("renew", () => api("POST", `pcs/${pc.root}/link`)).then((ok) => ok && live.toast("The old link no longer works"))}><RefreshCw />New link</button></footer>}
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
  }, [pc.id, sharing.home, sharing.internet]);
  return (
    <Panel title={`Hand over ${pc.name}`} onClose={onClose}>
      <p>The PC moves to another computer with all files and programs.</p>
      <Reach sharing={sharing} />
      {open && <CopyLink link={link} label="Handover link" />}
      <ol className="quiet">
        <li>Send the link to someone who has Cloud-PC.</li>
        <li>They choose "Take over a PC" and paste it.</li>
        <li>Leave Cloud-PC open until your PC turns off.</li>
      </ol>
      <p className="quiet">Works once, for two hours. Browser logins are left out.</p>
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
      {busy && <p className="quiet" role="status"><span className="working" /> This takes a few minutes. Leave this window open.</p>}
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
  const wanted = useRef(path);
  wanted.current = path;
  const load = useCallback(async () => {
    try {
      const found = await api<FileList>("GET", `pcs/${pc.id}/files?path=${encodeURIComponent(path)}`);
      if (wanted.current !== path) return;
      setList({ ...found, path });
      setProblem("");
    } catch (e) {
      if (wanted.current === path) setProblem(errorText(e));
    }
  }, [pc.id, path]);
  useEffect(() => void load(), [load]);

  const inside = (name: string) => (list?.path ? `${list.path}/${name}` : name);
  const send = (files: HTMLInputElement) => {
    const chosen = picked(files.files ?? []);
    files.value = "";
    void uploads.add(pc.id, path, chosen, false).then(load);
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
        <a className="button" href={`/api/pcs/${pc.id}/save`} download><Save />Save the PC as a file</a>
      </footer>
      <p className="quiet">You can drag files out to your own computer.</p>
    </Panel>
  );
}

export function NewBranch({ pc, onClose, onDone }: { pc: Pc; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState("");
  const { busy, run } = useTask();
  return (
    <Panel title={`Copy ${pc.name}`} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void run("branch", async () => onDone((await api<{ id: string }>("POST", `pcs/${pc.id}/branch`, { name })).id)))}>
        <p>Try anything in the copy. {pc.name} stays as it is, and you can merge later.</p>
        <label>Name<input data-first value={name} maxLength={40} placeholder="Try a new layout" onChange={(e) => setName(e.target.value)} /></label>
        <p className="quiet">Save your work first. Everyone here pauses for a moment.</p>
        <footer><button type="submit" className="main" disabled={!!busy}>{busy ? "Copying the PC" : "Make the copy"}</button></footer>
      </form>
    </Panel>
  );
}
