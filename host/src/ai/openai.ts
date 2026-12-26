// Talks to the GPT models from OpenAI.
import { ask, COMMAND, keyText, wheel, type Action, type Brain, type Call, type Provider, type Result, type Turn } from "./brain.ts";

const TOOLS = [
  { type: "computer" },
  { type: "function", name: COMMAND.name, description: COMMAND.description, parameters: COMMAND.schema, strict: true },
];
const CLICKS: Record<string, string> = { left: "left_click", right: "right_click", wheel: "middle_click" };
const picture = (data: string) => `data:image/jpeg;base64,${data}`;

function translate(action: any): Action[] {
  const coordinate = [action.x, action.y], text = action.keys?.length ? keyText(action.keys) : undefined;
  switch (action.type) {
    case "click":
      if (action.button === "back" || action.button === "forward") return [{ name: "key", input: { text: action.button === "back" ? "alt+left" : "alt+right" } }];
      return [{ name: CLICKS[action.button] ?? "left_click", input: { coordinate, text } }];
    case "double_click": return [{ name: "double_click", input: { coordinate, text } }];
    case "move": return [{ name: "mouse_move", input: { coordinate } }];
    case "type": return [{ name: "type", input: { text: String(action.text ?? "") } }];
    case "keypress": return [{ name: "key", input: { text: keyText(action.keys) } }];
    case "wait": return [{ name: "wait", input: { duration: 2 } }];
    case "screenshot": return [];
    case "drag": {
      const from = action.path?.[0], to = action.path?.at(-1);
      return from ? [{ name: "left_click_drag", input: { start_coordinate: [from.x, from.y], coordinate: [to.x, to.y], text } }] : [];
    }
    case "scroll": {
      const across = Number(action.scroll_x) || 0, down = Number(action.scroll_y) || 0;
      const parts: [number, string][] = [[down, down > 0 ? "down" : "up"], [across, across > 0 ? "right" : "left"]];
      return parts.filter(([pixels]) => pixels).map(([pixels, way]) => ({ name: "scroll", input: { coordinate, text, scroll_direction: way, scroll_amount: wheel(pixels) } }));
    }
    default: return [{ name: String(action.type), input: {} }];
  }
}

class OpenAi implements Brain {
  private history: object[] = [];
  private readonly address: string;
  private readonly headers: Record<string, string>;

  constructor(key: string, address = "https://api.openai.com") {
    this.address = address;
    this.headers = { Authorization: `Bearer ${key}` };
  }

  async check() {
    await ask(`${this.address}/v1/models`, this.headers);
  }

  tell(text: string, image: string) {
    this.history.push({ role: "user", content: [{ type: "input_text", text }, { type: "input_image", image_url: picture(image), detail: "original" }] });
  }

  async think(model: string, rules: string, signal: AbortSignal): Promise<Turn> {
    const answer = await ask(`${this.address}/v1/responses`, this.headers, {
      model, instructions: rules, input: this.history, tools: TOOLS, store: false, reasoning: { effort: "medium" }, max_output_tokens: 8000,
    }, signal);
    const output: any[] = answer.output ?? [];
    this.history.push(...output);
    const parts = output.filter((item) => item.type === "message").flatMap((item) => item.content ?? []);
    const calls: Call[] = [];
    let confirm: string | undefined;
    for (const item of output) {
      if (item.type === "computer_call") {
        const checks = item.pending_safety_checks ?? [];
        if (checks.length) confirm = checks.map((check: any) => check.message ?? check.code ?? "").filter(Boolean).join(" ") || "a safety check";
        calls.push({ id: item.call_id, name: "computer", actions: (item.actions ?? [item.action]).filter(Boolean).flatMap(translate), needsImage: true });
      } else if (item.type === "function_call") {
        let command: unknown;
        try {
          command = JSON.parse(item.arguments).command;
        } catch {}
        const known = item.name === COMMAND.name && typeof command === "string";
        calls.push({ id: item.call_id, name: item.name, actions: [], ...(known ? { command: command as string } : { problem: "run_command needs a command" }) });
      }
    }
    const usage = answer.usage ?? {}, read = usage.input_tokens_details?.cached_tokens ?? 0;
    return {
      texts: parts.flatMap((part: any) => (part.type === "output_text" ? [part.text] : part.type === "refusal" ? [part.refusal] : [])), calls, confirm,
      usage: { input: (usage.input_tokens ?? 0) - read, read, written: 0, output: usage.output_tokens ?? 0 },
      end: answer.status === "incomplete" ? "cut" : parts.some((part: any) => part.type === "refusal") ? "refused" : calls.length ? "calls" : "done",
    };
  }

  report(results: Result[]) {
    const problems: string[] = [];
    for (const { call, text, images, failed } of results) {
      if (call.needsImage) {
        this.history.push({ type: "computer_call_output", call_id: call.id, output: { type: "computer_screenshot", image_url: picture(images.at(-1)!), detail: "original" } });
        if (failed) problems.push(text);
      } else this.history.push({ type: "function_call_output", call_id: call.id, output: text });
    }
    if (problems.length) this.history.push({ role: "user", content: [{ type: "input_text", text: `A screen action did not work: ${problems.join(" ")}` }] });
  }

  forget() {
    this.history = [];
  }
}

export const openai: Provider = {
  name: "ChatGPT", maker: "OpenAI", key: /^sk-(?!ant-)[\w-]{16,300}$/, hint: "It starts with sk-.",
  models: [
    { id: "gpt-6-luna", name: "GPT-6 Luna", about: "very cheap", price: { input: 0.1, read: 0.01, output: 0.5 } },
    { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", about: "better and dearer", price: { input: 1, read: 0.05, output: 5 } },
  ],
  open: (key, address) => new OpenAi(key, address),
};
