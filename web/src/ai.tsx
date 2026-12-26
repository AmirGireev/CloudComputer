// Lets a person add their AI key, give the AI a task and follow what it does and costs.
import { useEffect, useRef, useState } from "react";
import type { Helper, HelperProvider, Pc } from "../../shared/protocol.ts";
import { api } from "./api.ts";
import { Panel, useTask } from "./parts.tsx";

const money = (dollars: number) => (!dollars ? "0 cents" : dollars < 1 ? `${dollars < 0.1 ? (dollars * 100).toFixed(1) : Math.round(dollars * 100)} cents` : `$${dollars.toFixed(2)}`);

export function StopAi({ helper }: { helper: Helper }) {
  const { busy, run } = useTask();
  return (
    <span className="note" role="status"><span className="working" />{helper.name} is working, about {money(helper.spent)}
      <button type="button" className="small" disabled={!!busy} onClick={() => void run("stop", () => api("DELETE", `pcs/${helper.pc}/helper`))}>Stop</button>
    </span>
  );
}

interface Props {
  pc: Pc;
  helper: Helper | null;
  onClose: () => void;
  onWatch: (screen: number) => void;
  part: number | null;
}

export function AskAi({ pc, helper, onClose, onWatch, part }: Props) {
  return <Panel title={`Ask ${helper?.name ?? "an AI"}`} onClose={onClose}>{helper ? <Talk pc={pc} helper={helper} onWatch={onWatch} part={part} /> : <AddKey />}</Panel>;
}

const PROVIDERS: Record<HelperProvider, { name: string; maker: string; start: string; page: string; address: string }> = {
  claude: { name: "Claude", maker: "Anthropic", start: "sk-ant-", page: "Claude Console", address: "https://platform.claude.com/settings/keys" },
  openai: { name: "ChatGPT", maker: "OpenAI", start: "sk-", page: "OpenAI platform", address: "https://platform.openai.com/api-keys" },
  gemini: { name: "Gemini", maker: "Google", start: "", page: "Google AI Studio", address: "https://aistudio.google.com/apikey" },
};

function AddKey() {
  const [key, setKey] = useState("");
  const [provider, setProvider] = useState<HelperProvider>("claude");
  const { maker, start, page, address } = PROVIDERS[provider];
  const { busy, run } = useTask();
  return (
    <form autoComplete="off" onSubmit={(e) => (e.preventDefault(), void run("key", () => api("PUT", "helper", { provider, key })))}>
      <p>An AI can work in this PC for you, on its own screen that you can watch or next to you on yours. You pay for it with your own key.</p>
      <div className="choice" role="radiogroup" aria-label="AI">
        {Object.entries(PROVIDERS).map(([id, { name, maker: by }]) => (
          <label key={id} data-chosen={provider === id}><input type="radio" name="provider" checked={provider === id} onChange={() => setProvider(id as HelperProvider)} /><span>{name}<small>{by}</small></span></label>
        ))}
      </div>
      <label>Your API key from {maker}<input data-first type="password" autoComplete="off" required placeholder={start} value={key} onChange={(e) => setKey(e.target.value)} /></label>
      <p className="quiet">You get a key on the <a href={address} target="_blank" rel="noreferrer">{page}</a>. A normal subscription does not include it. The key is only kept in memory on the host computer until Cloud-PC is closed. It never gets into the shared PC, and nobody else can use it. Use it only if you trust the person who runs this Cloud-PC.</p>
      <footer><button type="submit" className="main" disabled={!!busy}>{busy ? "Checking the key" : "Use this key"}</button></footer>
    </form>
  );
}

function Talk({ pc, helper, onWatch, part }: Omit<Props, "helper" | "onClose"> & { helper: Helper }) {
  const [text, setText] = useState("");
  const [mine, setMine] = useState(() => localStorage.getItem("ai-here") === "yes");
  const [limit, setLimit] = useState(String(helper.limit));
  const { busy, run } = useTask();
  const notes = useRef<HTMLDivElement>(null);
  const here = helper.pc === pc.id, working = helper.status === "working";
  const seen = here ? helper.notes : [];
  const change = (body: object) => void run("change", () => api("PATCH", "helper", body));
  useEffect(() => void notes.current?.scrollTo(0, notes.current.scrollHeight), [seen.length]);

  return (
    <>
      {seen.length > 0 && <div className="talk" ref={notes} aria-live="polite">{seen.map((note, i) => <p key={i} data-from={note.from}>{note.text}</p>)}</div>}
      {working ? (
        <footer>
          {here && !helper.mine && helper.screen !== null && <button type="button" onClick={() => onWatch(helper.screen!)}>Watch its screen</button>}
          <button type="button" className="danger" disabled={!!busy} onClick={() => void run("stop", () => api("DELETE", `pcs/${helper.pc}/helper`))}>Stop {helper.name}</button>
        </footer>
      ) : (
        <form onSubmit={(e) => (e.preventDefault(), void run("ask", () => api("POST", `pcs/${pc.id}/helper`, { text, part: mine ? part : undefined })).then((ok) => ok && setText("")))}>
          <label>What should {helper.name} do?<textarea data-first required rows={3} maxLength={8000} placeholder="Start the project, open it in the browser and tell me why the login page stays empty" value={text} onChange={(e) => setText(e.target.value)} /></label>
          {part !== null && <label className="switch"><input type="checkbox" checked={mine} onChange={(e) => (setMine(e.target.checked), localStorage.setItem("ai-here", e.target.checked ? "yes" : "no"))} /><span>Work on my screen<small>{helper.name} works next to you with its own mouse pointer. Off, it gets a screen of its own.</small></span></label>}
          <footer>
            {here && helper.screen !== null && pc.screens.some((s) => s.screen === helper.screen) && <button type="button" onClick={() => onWatch(helper.screen!)}>See its screen</button>}
            <button type="submit" className="main" disabled={!!busy}>Start</button>
          </footer>
        </form>
      )}
      <div className="spent"><span>About {money(helper.spent)} of {money(helper.limit)} used</span><progress value={helper.spent} max={helper.limit} aria-label="Used part of your cost limit" /></div>
      <details>
        <summary>Model, limit and key</summary>
        <div className="panel-body">
          <div className="pair">
            <label>Model<select value={helper.model} disabled={working || !!busy} onChange={(e) => change({ model: e.target.value })}>
              {helper.models.map(({ id, about }) => <option key={id} value={id}>{about}</option>)}
            </select></label>
            <label>Cost limit in dollars<input type="number" min="0.05" max="100" step="0.05" value={limit} disabled={working} onChange={(e) => setLimit(e.target.value)} onBlur={() => Number(limit) !== helper.limit && change({ limit: Number(limit) })} /></label>
          </div>
          <p className="quiet">The cost is an estimate. {helper.name} stops by itself at the limit. You see the exact amount at {helper.maker}.</p>
          <footer><button type="button" onClick={() => void run("forget", () => api("DELETE", "helper"))}>Remove my key or use another AI</button></footer>
        </div>
      </details>
    </>
  );
}
