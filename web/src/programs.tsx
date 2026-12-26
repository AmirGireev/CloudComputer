// Shows programs that can be added to a PC and installs them with one click.
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Pc } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { live } from "./live.ts";
import { Panel, useTask } from "./parts.tsx";

const MORE = "More";
const PROGRAMS: Record<string, [string, string[]][]> = {
  "AI apps": [
    ["Claude", ["claude-desktop"]],
    ["ChatGPT", ["chatgpt"]],
    ["Gemini", ["gemini-window"]],
    ["Cursor", ["cursor"]],
  ],
  Development: [
    ["VS Code", ["code"]],
    ["Godot 3", ["godot3"]],
    ["GitHub command line", ["gh"]],
    ["DB Browser", ["sqlitebrowser"]],
  ],
  "Languages and servers": [
    ["Node.js", ["nodejs"]],
    ["Python tools", ["python3-pip", "python3-venv"]],
    ["Jupyter", ["jupyter-notebook"]],
    ["C and C++", ["build-essential", "gdb"]],
    ["CMake", ["cmake"]],
    ["Java", ["default-jdk"]],
    ["Maven", ["maven"]],
    ["Go", ["golang"]],
    ["Rust", ["rustc", "cargo"]],
    ["PHP", ["php-cli", "composer"]],
    ["Ruby", ["ruby-full"]],
    ["R", ["r-base"]],
    ["PostgreSQL", ["postgresql"]],
    ["Redis", ["redis-server"]],
  ],
  "Office and study": [
    ["WordCraft", ["wordcraft"]],
    ["GridCraft", ["gridcraft"]],
    ["DeckCraft", ["deckcraft"]],
    ["PdfCraft", ["pdfcraft"]],
  ],
  "Pictures and design": [
    ["PhotoCraft", ["photocraft"]],
    ["Krita", ["krita"]],
    ["Drawing", ["drawing"]],
    ["Dia", ["dia"]],
    ["Blender", ["blender"]],
  ],
  "Music and video": [
    ["VLC", ["vlc"]],
    ["Audacity", ["audacity"]],
    ["Shotcut", ["shotcut"]],
    ["Kdenlive", ["kdenlive"]],
  ],
  Internet: [
    ["Chrome", ["google-chrome-stable"]],
  ],
  [MORE]: [
    ["Firefox", ["firefox-esr"]],
    ["LibreOffice", ["libreoffice-writer", "libreoffice-calc", "libreoffice-impress", "libreoffice-gtk3"]],
    ["Remmina", ["remmina"]],
    ["Thunderbird", ["thunderbird"]],
    ["KeePassXC", ["keepassxc"]],
    ["Chess", ["gnome-chess"]],
    ["Solitaire", ["aisleriot"]],
    ["Luanti", ["luanti"]],
    ["Meld", ["meld"]],
    ["Arduino", ["arduino"]],
    ["Geany", ["geany"]],
    ["Gitg", ["gitg"]],
    ["FileZilla", ["filezilla"]],
    ["MariaDB", ["mariadb-server"]],
    ["Nginx", ["nginx"]],
    ["PDF Arranger", ["pdfarranger"]],
    ["Calibre", ["calibre"]],
    ["GNU Octave", ["octave"]],
    ["GeoGebra", ["geogebra"]],
    ["Xournal++", ["xournalpp"]],
    ["TeXstudio", ["texstudio"]],
    ["GIMP", ["gimp"]],
    ["Inkscape", ["inkscape"]],
    ["Scribus", ["scribus"]],
    ["OpenSCAD", ["openscad"]],
    ["HandBrake", ["handbrake"]],
    ["MuseScore", ["musescore3"]],
  ],
};

export function programNames(packages: string[]) {
  const known = Object.values(PROGRAMS).flat().filter(([, needed]) => needed.every((name) => packages.includes(name)));
  const used = new Set(known.flatMap(([, needed]) => needed));
  return { names: known.map(([name]) => name), rest: packages.filter((name) => !used.has(name)) };
}

export function Programs({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const [installed, setInstalled] = useState<string[] | null>(null);
  const [all, setAll] = useState(false);
  const [text, setText] = useState("");
  const { busy, run } = useTask();
  const load = useCallback(() => api<string[]>("GET", `pcs/${pc.id}/programs`).then(setInstalled, () => setInstalled((now) => now ?? [])), [pc.id]);
  useEffect(() => void load(), [load]);
  const install = (name: string, packages: string[]) => run(name, async () => {
    const { failed } = await api<{ failed: string[] }>("POST", `pcs/${pc.id}/programs`, { packages });
    await load();
    if (failed.length) throw new Error(`Could not install ${failed.join(", ")}. Check the name.`);
    live.toast(`${name} is installed on ${pc.name}`);
  });
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = Object.entries(PROGRAMS).map(([group, programs]) => ({
    group,
    programs: programs.map(([name, packages]) => ({ name, packages, done: packages.every((p) => installed?.includes(p)) }))
      .filter((p) => (all || !p.done || busy === p.name) && words.every((word) => `${group} ${p.name} ${p.packages.join(" ")}`.toLowerCase().includes(word))),
  })).filter((g) => g.programs.length);
  const list = (programs: (typeof groups)[number]["programs"]) => (
    <ul className="rows compact">
      {programs.map(({ name, packages, done }) => (
        <li key={name}><span>{name}</span>
          {done ? <span className="quiet">Installed</span> : <button type="button" disabled={!!busy} onClick={() => void install(name, packages)}>{busy === name ? "Installing" : "Install"}</button>}
        </li>
      ))}
    </ul>
  );
  const other = words.length > 0 && words.every((word) => /^[a-z0-9][a-z0-9+.:-]*$/.test(word)) && !Object.values(PROGRAMS).flat().some(([, packages]) => words.every((word) => packages.includes(word)));
  return (
    <Panel title={`Add programs to ${pc.name}`} onClose={onClose}>
      <div className="find">
        <input data-first type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search programs" aria-label="Search programs" />
        <label className="switch"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Show installed</label>
      </div>
      {!installed ? <p className="quiet"><span className="working" /> Looking at what is installed</p> : groups.map(({ group, programs }) => (
        group === MORE && !words.length
          ? <details key={group} className="programs more"><summary><ChevronDown />More</summary>{list(programs)}</details>
          : <section key={group} className="programs"><h3>{group}</h3>{list(programs)}</section>
      ))}
      {installed && other && (
        <ul className="rows compact">
          <li><span>{words.join(" ")}<small>Not in this list, but maybe in Debian</small></span>
            <button type="button" disabled={!!busy} onClick={() => void install(words.join(" "), words).then((ok) => ok && setText(""))}>{busy === words.join(" ") ? "Installing" : "Try it"}</button>
          </li>
        </ul>
      )}
      <p className="quiet">Windows programs do not run here.</p>
    </Panel>
  );
}
