// Sends files and whole folders to a PC and asks before anything is replaced.
import { useCallback, useState, type ReactNode } from "react";
import type { FileList } from "../../shared/protocol.ts";
import { api, errorText, upload } from "./api.ts";
import { live } from "./live.ts";
import { Panel } from "./parts.tsx";

export interface Item {
  path: string;
  file: File;
}

type Answer = "replace" | "both" | "cancel";

const top = (path: string) => path.split("/")[0]!;

export const picked = (files: Iterable<File>): Item[] => [...files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));

export async function dropped(data: DataTransfer): Promise<Item[]> {
  const entries = [...data.items].map((item) => item.webkitGetAsEntry()).filter((entry) => entry !== null);
  if (!entries.length) return picked(data.files);
  const items: Item[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((done, fail) => (entry as FileSystemFileEntry).file(done, fail));
      items.push({ path: entry.fullPath.slice(1), file });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
      if (!part.length) return;
      for (const child of part) await walk(child);
    }
  };
  for (const entry of entries) await walk(entry);
  return items;
}

export function freeName(name: string, taken: Set<string>) {
  const dot = name.lastIndexOf(".");
  const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let number = 2; ; number++) if (!taken.has(`${stem} (${number})${end}`)) return `${stem} (${number})${end}`;
}

export function useUploads(pc: string) {
  const [progress, setProgress] = useState<number | null>(null);
  const [question, setQuestion] = useState<{ names: string[]; folder: boolean; answer: (answer: Answer) => void } | null>(null);

  const start = useCallback(async (folder: string, items: Item[]) => {
    if (!items.length) return void live.toast("There are no files in it.", "problem");
    try {
      const there = new Set((await api<FileList>("GET", `pcs/${pc}/files?path=${encodeURIComponent(folder)}`)).items.map((item) => item.name));
      const clash = [...new Set(items.map((item) => top(item.path)))].filter((name) => there.has(name));
      if (clash.length) {
        const answer = await new Promise<Answer>((done) => setQuestion({ names: clash, folder: items.some((item) => item.path.includes("/") && clash.includes(top(item.path))), answer: done }));
        setQuestion(null);
        if (answer === "cancel") return;
        if (answer === "both") {
          const names = new Map(clash.map((name) => [name, freeName(name, there)]));
          items = items.map((item) => ({ ...item, path: (names.get(top(item.path)) ?? top(item.path)) + item.path.slice(top(item.path).length) }));
        }
      }
      const total = items.reduce((sum, item) => sum + item.file.size, 0) || 1;
      const sent = new Array<number>(items.length).fill(0);
      let next = 0;
      setProgress(0);
      const worker = async () => {
        while (next < items.length) {
          const index = next++, { path, file } = items[index]!;
          await upload(`pcs/${pc}/file?path=${encodeURIComponent(folder ? `${folder}/${path}` : path)}`, file, (part) => {
            sent[index] = part * file.size;
            setProgress(sent.reduce((sum, bytes) => sum + bytes, 0) / total);
          });
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
      live.toast(items.length === 1 ? `${items[0]!.path} is on the PC` : `${items.length} files are on the PC`);
    } catch (problem) {
      live.toast(errorText(problem), "problem");
    } finally {
      setProgress(null);
    }
  }, [pc]);

  const dialog: ReactNode = question && (
    <Panel title={question.names.length === 1 ? `${question.names[0]} already exists` : `${question.names.length} names already exist`} onClose={() => question.answer("cancel")}>
      {question.names.length > 1 && <p className="quiet">{question.names.slice(0, 6).join(", ")}{question.names.length > 6 && " and more"}</p>}
      <p>Replacing cannot be undone.{question.folder && " In a folder, only files with the same name are replaced."}</p>
      <footer>
        <button type="button" onClick={() => question.answer("cancel")}>Cancel</button>
        <button type="button" onClick={() => question.answer("replace")}>Replace</button>
        <button type="button" className="main" data-first onClick={() => question.answer("both")}>Keep both</button>
      </footer>
    </Panel>
  );
  return { start, progress, dialog };
}
