// Shows programs that can be added to a PC and installs them with one click.
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Pc } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { live } from "./live.ts";
import { Panel, useTask } from "./parts.tsx";

const MORE = "More";
const PROGRAMS: Record<string, [string, string, string[]][]> = {
  "AI apps": [
    ["Claude", "Anthropic's app with chat and Claude Code, sign in with your own account", ["claude-desktop"]],
    ["ChatGPT", "OpenAI's app with chat and Codex, needs 1.6 GB", ["chatgpt"]],
    ["Gemini", "Google's AI in its own Chrome window, there is no Linux app", ["gemini-window"]],
    ["Cursor", "Code editor with AI, its new name is Grok Build", ["cursor"]],
  ],
  Code: [
    ["VS Code", "Write code", ["code"]],
    ["Godot 3", "Make 2D and 3D games", ["godot3"]],
    ["GitHub command line", "Pull requests and issues in the terminal", ["gh"]],
    ["DB Browser", "Open and edit SQLite databases", ["sqlitebrowser"]],
  ],
  "Languages and servers": [
    ["Node.js", "Run JavaScript and TypeScript", ["nodejs"]],
    ["Python tools", "Install Python packages for your project", ["python3-pip", "python3-venv"]],
    ["Jupyter", "Python notebooks in the browser", ["jupyter-notebook"]],
    ["C and C++", "Compiler, make and debugger", ["build-essential", "gdb"]],
    ["CMake", "Build larger C and C++ projects", ["cmake"]],
    ["Java", "Java 21 with compiler", ["default-jdk"]],
    ["Maven", "Build Java projects", ["maven"]],
    ["Go", "Go compiler and tools", ["golang"]],
    ["Rust", "Rust compiler and Cargo", ["rustc", "cargo"]],
    ["PHP", "PHP and Composer", ["php-cli", "composer"]],
    ["Ruby", "Ruby with its tools", ["ruby-full"]],
    ["R", "Statistics and charts", ["r-base"]],
    ["PostgreSQL", "Database server", ["postgresql"]],
    ["Redis", "Fast store for data in memory", ["redis-server"]],
  ],
  "Office and study": [
    ["WordCraft", "Word documents", ["wordcraft"]],
    ["GridCraft", "Excel spreadsheets", ["gridcraft"]],
    ["DeckCraft", "PowerPoint slides", ["deckcraft"]],
    ["PdfCraft", "Read, edit and sign PDF files", ["pdfcraft"]],
    ["LibreOffice", "Another office suite", ["libreoffice-writer", "libreoffice-calc", "libreoffice-impress", "libreoffice-gtk3"]],
  ],
  "Pictures and design": [
    ["PhotoCraft", "Edit photos", ["photocraft"]],
    ["Krita", "Draw and paint", ["krita"]],
    ["Drawing", "Simple painting, like Paint", ["drawing"]],
    ["Dia", "Flowcharts and diagrams", ["dia"]],
    ["Blender", "3D models and animation, slow without a graphics card", ["blender"]],
  ],
  "Music and video": [
    ["VLC", "Play videos and music", ["vlc"]],
    ["Audacity", "Record and cut sound", ["audacity"]],
    ["Shotcut", "Cut videos", ["shotcut"]],
    ["Kdenlive", "Cut videos with many tracks", ["kdenlive"]],
  ],
  "Internet and safety": [
    ["Chrome", "Google's browser", ["google-chrome-stable"]],
    ["Firefox", "Mozilla's browser, to test your website", ["firefox-esr"]],
  ],
  [MORE]: [
    ["Remmina", "Control other computers", ["remmina"]],
    ["Thunderbird", "Email and calendar", ["thunderbird"]],
    ["KeePassXC", "Store passwords in one locked file", ["keepassxc"]],
    ["Chess", "Play against the computer", ["gnome-chess"]],
    ["Solitaire", "Over 80 card games", ["aisleriot"]],
    ["Luanti", "Build with blocks, alone or together", ["luanti"]],
    ["Meld", "Compare files and folders side by side", ["meld"]],
    ["Arduino", "Program Arduino boards", ["arduino"]],
    ["Geany", "Small and fast code editor", ["geany"]],
    ["Gitg", "See the history of your Git project", ["gitg"]],
    ["FileZilla", "Upload files to a server", ["filezilla"]],
    ["MariaDB", "Database server that works like MySQL", ["mariadb-server"]],
    ["Nginx", "Web server", ["nginx"]],
    ["PDF Arranger", "Merge, split and sort PDF pages", ["pdfarranger"]],
    ["Calibre", "Read and sort e-books", ["calibre"]],
    ["GNU Octave", "Calculate like in MATLAB", ["octave"]],
    ["GeoGebra", "Geometry and functions", ["geogebra"]],
    ["Xournal++", "Handwritten notes, also on top of PDFs", ["xournalpp"]],
    ["TeXstudio", "Write papers with LaTeX", ["texstudio"]],
    ["GIMP", "Edit photos with many tools", ["gimp"]],
    ["Inkscape", "Logos and vector graphics", ["inkscape"]],
    ["Scribus", "Flyers, posters and magazines", ["scribus"]],
    ["OpenSCAD", "3D models for printing", ["openscad"]],
    ["HandBrake", "Convert videos", ["handbrake"]],
    ["MuseScore", "Write sheet music", ["musescore3"]],
  ],
};

export function programNames(packages: string[]) {
  const known = Object.values(PROGRAMS).flat().filter(([, , needed]) => needed.every((name) => packages.includes(name)));
  const used = new Set(known.flatMap(([, , needed]) => needed));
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
    programs: programs.map(([name, about, packages]) => ({ name, about, packages, done: packages.every((p) => installed?.includes(p)) }))
      .filter((p) => (all || !p.done || busy === p.name) && words.every((word) => `${group} ${p.name} ${p.about} ${p.packages.join(" ")}`.toLowerCase().includes(word))),
  })).filter((g) => g.programs.length);
  const list = (programs: (typeof groups)[number]["programs"]) => (
    <ul className="rows compact">
      {programs.map(({ name, about, packages, done }) => (
        <li key={name}><span>{name}<small>{about}</small></span>
          {done ? <span className="quiet">Installed</span> : <button type="button" disabled={!!busy} onClick={() => void install(name, packages)}>{busy === name ? "Installing" : "Install"}</button>}
        </li>
      ))}
    </ul>
  );
  const other = words.length > 0 && words.every((word) => /^[a-z0-9][a-z0-9+.:-]*$/.test(word)) && !Object.values(PROGRAMS).flat().some(([, , packages]) => words.every((word) => packages.includes(word)));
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
          <li><span>{words.join(" ")}<small>Not in this list. Debian has thousands more, try it by its package name.</small></span>
            <button type="button" disabled={!!busy} onClick={() => void install(words.join(" "), words).then((ok) => ok && setText(""))}>{busy === words.join(" ") ? "Installing" : "Try it"}</button>
          </li>
        </ul>
      )}
      <p className="quiet">You can also download and install programs yourself inside the PC. It is Linux, so Windows programs do not run.</p>
    </Panel>
  );
}
