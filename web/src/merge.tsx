// Explains in plain words what is different between two PCs and merges them.
import { Code2, File as FileIcon, FileText, GitBranch, Image as ImageIcon, Link2, Package, RefreshCw, Settings } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MergeChoice, MergeFile, MergePlan, MergeResult, MergeSide, Pc } from "../../shared/protocol.ts";
import { api, errorText } from "./api.ts";
import { andList, plain, plainNames, plainPrograms, type Kind } from "./explain.ts";
import { goBack } from "./history.tsx";
import { live } from "./live.ts";
import { Panel, useTask } from "./parts.tsx";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const time = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const ICONS: Record<Kind, typeof FileIcon> = { file: FileIcon, picture: ImageIcon, document: FileText, code: Code2, shortcut: Link2, settings: Settings, git: GitBranch, system: Package };

const Icon = ({ kind }: { kind: Kind }) => {
  const Shape = ICONS[kind];
  return <Shape aria-hidden />;
};

function Lines({ title, lines, all, tone }: { title: string; lines: string[]; all: number; tone: "more" | "less" }) {
  if (!lines.length) return null;
  return (
    <div className={`lines ${tone}`}>
      <b>{title}</b>
      <ul>{lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
      {all > lines.length && <small>and {count(all - lines.length, "more line")}</small>}
    </div>
  );
}

function Difference({ side, only }: { side: MergeSide; only?: string }) {
  if (side.picture) return <img src={side.picture} alt="" />;
  if (!side.more || !side.less) return <p className="quiet">This kind of file has no preview.</p>;
  if (only && !side.more.length && side.less.length) return <p className="quiet">Has nothing that the other one doesn't have.</p>;
  if (!side.more.length && !side.less.length) return <p className="quiet">The words are the same. Only the look or something invisible changed.</p>;
  return (<>
    <Lines title={only ?? "Added"} lines={side.more} all={side.added ?? 0} tone="more" />
    <Lines title="Removed" lines={only ? [] : side.less} all={side.removed ?? 0} tone="less" />
  </>);
}

const beside = (name: string, label: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${label})${name.slice(dot)}` : `${name} (${label})`;
};

export function Merge({ pc, family, onClose, onDone }: { pc: Pc; family: Pc[]; onClose: () => void; onDone: (into: Pc) => void }) {
  const [from, setFrom] = useState(pc.parent ? pc.id : (family.find((p) => p.parent === pc.id) ?? family.find((p) => p.id !== pc.id)!).id);
  const [into, setInto] = useState(pc.parent ?? pc.id);
  const [plan, setPlan] = useState<MergePlan | null>(null);
  const [problem, setProblem] = useState("");
  const [choices, setChoices] = useState<Record<string, MergeChoice>>({});
  const { busy, run } = useTask();
  const newest = useRef(0);
  const compare = useCallback(() => {
    const number = ++newest.current;
    setPlan(null);
    setProblem("");
    setChoices({});
    api<MergePlan>("GET", `pcs/${from}/merge?into=${into}`).then((found) => {
      if (number !== newest.current) return;
      setChoices(Object.fromEntries(found.files.filter((f) => f.action === "conflict" && plain(f.path).kind === "settings").map((f) => [f.path, "ours"])));
      setPlan(found);
    }, (e) => number === newest.current && setProblem(errorText(e)));
  }, [from, into]);
  useEffect(compare, [compare]);

  const source = family.find((p) => p.id === from) ?? pc, target = family.find((p) => p.id === into) ?? pc;
  const files = (plan?.files ?? []).map((file) => ({ file, about: plain(file.path) }));
  const conflicts = files.filter(({ file }) => file.action === "conflict"), clear = files.filter(({ file }) => file.action !== "conflict");
  const single = conflicts.filter(({ about }) => !about.group);
  const groups = [...Map.groupBy(conflicts.filter(({ about }) => about.group), ({ about }) => (about.kind === "settings" ? "settings" : about.group))].map(([key, list]) => ({
    key, kind: list[0]!.about.kind, names: [...new Set(list.map(({ about }) => about.name))], paths: list.map(({ file }) => file.path),
  }));
  const own = clear.filter(({ about }) => !about.group);
  const quiet = [...Map.groupBy(clear.filter(({ about }) => about.group), ({ about }) => about.group).values()];
  const folders = own.length > 12 ? [...Map.groupBy(own, ({ about }) => about.place)].map(([place, list]) => ({ place, list })) : [];
  const open = single.filter(({ file }) => !choices[file.path]).length + groups.filter((group) => !choices[group.paths[0]!]).length;
  const nothing = plan && !plan.files.length && !plan.programs.length;

  const choose = (paths: string[], side: MergeChoice) => setChoices((now) => ({ ...now, ...Object.fromEntries(paths.map((path) => [path, side])) }));
  const all = (side: MergeChoice) => {
    for (const { file } of single) choose([file.path], side !== "both" ? side : file.oursGone ? "theirs" : file.theirsGone ? "ours" : "both");
    if (side !== "both") for (const group of groups) choose(group.paths, side);
  };
  const pick = (next: string, other: string, set: (id: string) => void, swap: (id: string) => void) => {
    if (next === other) swap(next === from ? into : from);
    set(next);
  };
  const names = family.map((p) => <option key={p.id} value={p.id}>{p.name}{p.parent ? "" : " (main PC)"}</option>);
  const merge = () => run("merge", async () => {
    const { counts, skipped, installed, failed, undo } = await api<MergeResult>("POST", `pcs/${from}/merge`, { id: plan!.id, choices });
    const done = Object.values(counts).reduce((a, b) => a + b, 0);
    live.toast(`Merged ${count(done, "file")} into ${target.name}${installed.length ? ` and installed ${plainPrograms(plan!.programs.filter((name) => installed.includes(name)))}` : ""}`, "info", undo ? {
      label: "Undo", run: () => void goBack(target, { id: undo, at: Number(undo) }).catch((e) => live.toast(errorText(e), "problem")),
    } : undefined);
    if (failed.length) live.toast(`Could not install in ${target.name}: ${failed.join(", ")}`, "problem");
    if (skipped.length) live.toast(`Could not merge ${plainNames(skipped).join(", ")}`, "problem");
    onDone(target);
  });

  const number = (action: MergeFile["action"]) => own.filter(({ file }) => file.action === action).length;
  const sum = andList([
    number("add") && count(number("add"), "new file"),
    number("change") + number("merge") && count(number("change") + number("merge"), "changed file"),
    number("delete") && count(number("delete"), "deleted file"),
    single.length && count(single.length, "file you both changed", "files you both changed"),
    plan?.programs.length && "new programs",
    (quiet.length || groups.length) && "some program settings",
  ].filter((part): part is string => !!part));
  const happens: Record<MergeFile["action"], string> = {
    add: `New, gets added to ${target.name}`, change: `Changed in ${source.name}, replaces the old one`, merge: "Changed in both, both changes are kept",
    delete: `Deleted in ${source.name}, gets deleted`, conflict: "",
  };
  const row = ({ file, about }: (typeof files)[number]) => {
    const line = <><Icon kind={about.kind} /><span><strong>{about.name}</strong><small>{about.what} {about.place}</small></span><small>{happens[file.action]}</small></>;
    return <li key={file.path}>{file.theirs ? <details><summary>{line}</summary><div className="difference"><Difference side={file.theirs} only={file.action === "add" ? "What is in it" : undefined} /></div></details> : line}</li>;
  };
  const answer = (key: string, paths: string[], side: MergeChoice, text: string) => (
    <span><input type="radio" name={key} checked={choices[paths[0]!] === side} onChange={() => choose(paths, side)} />{text}</span>
  );

  return (
    <Panel title="Merge" onClose={onClose} wide>
      <div className="pair">
        <label>Take the changes from<select value={from} disabled={!!busy} onChange={(e) => pick(e.target.value, into, setFrom, setInto)}>{names}</select></label>
        <label>Put them into<select value={into} disabled={!!busy} onChange={(e) => pick(e.target.value, from, setInto, setFrom)}>{names}</select></label>
      </div>
      {!plan && !problem && <p className="quiet" role="status"><span className="working" /> Comparing both PCs</p>}
      {problem && <p className="warn">{problem}</p>}
      {nothing && <p>{target.name} already has everything from {source.name}. There is nothing to merge.</p>}
      {plan && !nothing && <p><strong>{source.name} has {sum}.</strong> {open ? `${count(open, "question")} for you, the rest happens by itself.` : "You don't have to decide anything."}</p>}

      {single.length + groups.length > 1 && (
        <div className="actions">
          {single.length > 0 && <button type="button" onClick={() => all("both")}>Keep both for all</button>}
          <button type="button" onClick={() => all("ours")}>Keep all from {target.name}</button>
          <button type="button" onClick={() => all("theirs")}>Keep all from {source.name}</button>
        </div>
      )}
      {single.map(({ file, about }) => (
        <fieldset key={file.path} className="conflict">
          <legend><Icon kind={about.kind} />{about.name}</legend>
          <p>{about.what} {about.place}. {file.oursGone || file.theirsGone ? "One of you deleted it, the other one changed it." : file.isNew ? "You both made a file with this name." : "You both changed it."} Which one do you want?</p>
          <div className="sides">
            {([["ours", target.name, file.ours, file.oursGone], ["theirs", source.name, file.theirs, file.theirsGone]] as const).map(([side, name, seen, gone]) => (
              <label key={side} data-chosen={choices[file.path] === side}>
                {answer(file.path, [file.path], side, gone ? `Delete it, like in ${name}` : `The one from ${name}`)}
                {!gone && seen && <div className="difference">{seen.at && <small>Last changed {time.format(seen.at)}</small>}<Difference side={seen} only={file.isNew ? "Only in this one" : undefined} /></div>}
              </label>
            ))}
          </div>
          {!file.oursGone && !file.theirsGone && <label className="both">{answer(file.path, [file.path], "both", `Keep both. The one from ${source.name} is called “${beside(about.name, source.name)}”.`)}</label>}
        </fieldset>
      ))}
      {groups.map((group) => (
        <fieldset key={group.key} className="conflict">
          <legend><Icon kind={group.kind} />{group.kind === "settings" ? "Settings of programs" : group.names[0]}</legend>
          <p>{group.kind === "settings" ? `The settings of ${andList(group.names.map((name) => name.replace("Settings of ", "")))} are different on both PCs. Your own files are not affected. If you are not sure, leave it as it is.`
            : group.kind === "git" ? "Both PCs have different commits. Only one history can stay." : "Some files of programs are different on both PCs."}</p>
          <div className="sides">
            <label data-chosen={choices[group.paths[0]!] === "ours"}>{answer(group.key, group.paths, "ours", `Leave it as it is in ${target.name}`)}</label>
            <label data-chosen={choices[group.paths[0]!] === "theirs"}>{answer(group.key, group.paths, "theirs", `Take it from ${source.name}`)}</label>
          </div>
        </fieldset>
      ))}

      {(clear.length > 0 || !!plan?.programs.length) && (
        <section className="happens">
          <h3>This happens by itself</h3>
          <ul className="rows">
            {folders.length ? folders.map(({ place, list }) => (
              <li key={place}><details><summary><Icon kind="file" /><span><strong>{count(list.length, "file")} {place}</strong><small>{plainNames(list.slice(0, 3).map(({ file }) => file.path)).join(", ")}{list.length > 3 ? " and more" : ""}</small></span></summary><ul className="rows">{list.slice(0, 200).map(row)}</ul></details></li>
            )) : own.map(row)}
            {!!plan?.programs.length && <li><Icon kind="system" /><span><strong>{plainPrograms(plan.programs)}</strong><small>Installed in {source.name}</small></span><small>Gets installed in {target.name}</small></li>}
            {quiet.map((list) => <li key={list[0]!.about.group}><Icon kind={list[0]!.about.kind} /><span><strong>{list[0]!.about.name}</strong><small>{list[0]!.about.what}, {count(list.length, "file")}</small></span><small>Taken over from {source.name}</small></li>)}
          </ul>
        </section>
      )}
      <p className="quiet">{source.name} stays as it is. {target.name} is saved first, so you can undo the merge at any time in History.</p>
      <footer>
        <button type="button" onClick={compare} disabled={(!plan && !problem) || !!busy}><RefreshCw />Compare again</button>
        <button type="button" className="main" disabled={!plan || !!nothing || open > 0 || !!busy} onClick={() => void merge()}>{busy ? "Merging" : open ? `Answer ${count(open, "question")} first` : `Merge into ${target.name}`}</button>
      </footer>
    </Panel>
  );
}
