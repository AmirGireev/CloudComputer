// Holds the small building blocks that several pages use.
import { Ban, UserCheck, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Person, Quality } from "../../shared/protocol.ts";
import { api, errorText } from "./api.ts";
import { live, useLive } from "./live.ts";
import { Backdrop } from "./backdrop.tsx";

export function Panel({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const box = dialog.current!;
    box.showModal();
    box.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => box.close();
  }, []);
  return (
    <dialog ref={dialog} className={wide ? "panel wide" : "panel"} aria-label={title} onCancel={(e) => (e.preventDefault(), onClose())} onClick={(e) => e.target === dialog.current && onClose()}>
      <div className="panel-body">
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon" onClick={onClose} aria-label="Close"><X /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function useTask() {
  const [busy, setBusy] = useState("");
  const run = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name);
    try {
      await work();
      return true;
    } catch (problem) {
      live.toast(errorText(problem), "problem");
      return false;
    } finally {
      setBusy("");
    }
  };
  return { busy, run };
}

export function Toasts() {
  const { toasts } = useLive();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className="toast" data-tone={toast.tone}>
          <span>{toast.text}</span>
          {toast.action && <button type="button" onClick={() => (toast.action!.run(), live.dismiss(toast.id))}>{toast.action.label}</button>}
          <button type="button" className="icon" aria-label="Dismiss" onClick={() => live.dismiss(toast.id)}><X /></button>
        </div>
      ))}
    </div>
  );
}

export function QualityChoice({ value, texts, onChange }: { value: Quality; texts: Record<Quality, string>; onChange: (value: Quality) => void }) {
  return (
    <fieldset>
      <legend>Picture quality</legend>
      <div className="choice" role="radiogroup" aria-label="Picture quality">
        {(["low", "normal", "high"] as const).map((name) => (
          <label key={name} data-chosen={value === name}><input type="radio" name="quality" checked={value === name} onChange={() => onChange(name)} /><span>{name[0]!.toUpperCase() + name.slice(1)}<small>{texts[name]}</small></span></label>
        ))}
      </div>
    </fieldset>
  );
}

export function Scene({ children }: { children: ReactNode }) {
  return <main className="scene"><Backdrop /><div className="card"><img src="/icon.svg" alt="" width="52" height="52" />{children}</div></main>;
}

export function Face({ person }: { person: Person }) {
  return <span className="face" style={{ background: person.color }} title={person.name} data-online={person.online}>{[...person.name.trim()][0]?.toUpperCase() ?? "?"}</span>;
}

export const whereIs = (person: Person, root: string) => [person.banned.includes(root) ? "Banned" : person.online ? "Here now" : "Not here", person.device].filter(Boolean).join(", ");

export function BanButton({ person, root }: { person: Person; root: string }) {
  const { busy, run } = useTask(), banned = person.banned.includes(root);
  return (
    <button type="button" disabled={!!busy} onClick={() => void run("ban", () => api("PATCH", `pcs/${root}/people/${person.id}`, { banned: !banned }))}>
      {banned ? <UserCheck /> : <Ban />}{banned ? "Unban" : "Ban"}
    </button>
  );
}

export const sizeText = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB"];
  let step = 0;
  while (bytes >= 1000 && step < 3) {
    bytes /= 1000;
    step++;
  }
  return `${bytes < 10 && step ? bytes.toFixed(1) : Math.round(bytes)} ${units[step]}`;
};
