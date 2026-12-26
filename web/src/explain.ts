// Turns paths and packages into words that people without technical knowledge understand.
import { programNames } from "./programs.tsx";

export type Kind = "file" | "picture" | "document" | "code" | "shortcut" | "settings" | "git" | "system";
interface Plain { kind: Kind; group: string; name: string; what: string; place: string }

const KINDS: [RegExp, Kind, string][] = [
  [/^(png|jpe?g|gif|webp|bmp|svg|ico|heic)$/, "picture", "Picture"],
  [/^(docx?|docm|dotx|odt|rtf)$/, "document", "Text document"],
  [/^(xlsx?|xlsm|ods|csv|tsv)$/, "document", "Spreadsheet"],
  [/^(pptx?|odp|deckcraft)$/, "document", "Slides"],
  [/^pdf$/, "document", "PDF"],
  [/^(txt|md|log)$/, "document", "Text"],
  [/^(mp4|mkv|mov|webm|avi)$/, "file", "Video"],
  [/^(mp3|wav|ogg|flac|m4a)$/, "file", "Sound"],
  [/^(zip|tar|gz|tgz|xz|7z|rar|deb)$/, "file", "Packed file"],
  [/^(html?|css|scss|jsx?|tsx?|mjs|py|java|c|h|cpp|hpp|cs|go|rs|php|rb|sh|sql|ipynb|vue|svelte|kt|swift|r|lua)$/, "code", "Code"],
  [/^(json|ya?ml|toml|xml|ini|cfg|conf|env|lock|gitignore|properties)$/, "code", "Data of a project"],
  [/^desktop$/, "shortcut", "Shortcut to a program"],
];
const OWNERS: Record<string, string> = {
  bashrc: "the terminal", profile: "the terminal", bash_logout: "the terminal", bash_aliases: "the terminal", zshrc: "the terminal",
  gitconfig: "Git", ssh: "SSH", claude: "Claude", codex: "ChatGPT", "vscode-server": "VS Code", local: "programs", npmrc: "Node.js", pip: "Python",
};
const big = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function plain(path: string): Plain {
  const parts = path.replace(/^\/home\/pc\//, "").split("/"), last = parts.at(-1)!;
  if (path.startsWith("/") && !path.startsWith("/home/pc/")) return { kind: "system", group: "system", name: "Program files", what: "Files outside of the home folder", place: "" };
  const git = parts.indexOf(".git");
  if (git > 0) return { kind: "git", group: `git:${parts.slice(0, git).join("/")}`, name: `Git history of ${parts[git - 1]}`, what: "The commits of a project", place: "" };
  if (parts[0]!.startsWith(".")) {
    const key = parts[0]!.slice(1).replace(/\.json$/, ""), owner = OWNERS[key] ?? big(key);
    return { kind: "settings", group: `settings:${owner}`, name: `Settings of ${owner}`, what: "What the program remembers", place: "" };
  }
  const folders = parts.slice(0, -1), end = last.includes(".") ? last.split(".").at(-1)!.toLowerCase() : "";
  const [, kind, what] = KINDS.find(([test]) => test.test(end)) ?? [null, "file", "File"] as const;
  const name = kind === "shortcut" ? big(last.replace(/\.desktop$/, "").split(".").at(-1)!) : last;
  const place = !folders.length ? "in the home folder" : folders.length === 1 && folders[0] === "Desktop" ? "on the desktop" : `in ${folders.join(" › ")}`;
  return { kind, group: "", name, what, place };
}

export const plainNames = (paths: string[]) => [...new Set(paths.map((path) => plain(path).name))];

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const andList = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export function plainPrograms(packages: string[]) {
  const { names, rest } = programNames(packages);
  if (!names.length) return rest.length > 4 ? `${rest.slice(0, 3).join(", ")} and ${rest.length - 3} more` : andList(rest);
  return andList(names) + (rest.length ? ` and ${rest.length} smaller ${rest.length === 1 ? "package" : "packages"}` : "");
}
