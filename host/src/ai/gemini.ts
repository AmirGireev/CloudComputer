// Talks to the Gemini models from Google.
import { ask, COMMAND, keyText, SCREEN, wheel, type Action, type Brain, type Call, type Provider, type Result, type Turn } from "./brain.ts";

const TOOLS = [
  { type: "computer_use", environment: "desktop", enable_prompt_injection_detection: true, excluded_predefined_functions: ["mouse_down", "mouse_up", "key_down", "key_up"] },
  { type: "function", name: COMMAND.name, description: COMMAND.description, parameters: { type: "object", properties: COMMAND.schema.properties, required: COMMAND.schema.required } },
];
const CLICKS: Record<string, string> = { click: "left_click", double_click: "double_click", triple_click: "triple_click", middle_click: "middle_click", right_click: "right_click", move: "mouse_move" };
const point = (x: unknown, y: unknown) => [x, y].map((value, axis) => {
  const size = axis ? SCREEN.height : SCREEN.width;
  return Math.max(0, Math.min(size - 1, Math.floor((Number(value) / 1000) * size)));
});

function translate(name: string, given: Record<string, any>): Action[] {
  if (CLICKS[name]) return [{ name: CLICKS[name], input: { coordinate: point(given.x, given.y) } }];
  switch (name) {
    case "type": return [{ name: "type", input: { text: String(given.text ?? "") } }, ...(given.press_enter ? [{ name: "key", input: { text: "enter" } }] : [])];
    case "drag_and_drop": return [{ name: "left_click_drag", input: { start_coordinate: point(given.start_x, given.start_y), coordinate: point(given.end_x, given.end_y) } }];
    case "wait": return [{ name: "wait", input: { duration: Number(given.seconds ?? 1) } }];
    case "press_key": return [{ name: "key", input: { text: keyText(given.key) } }];
    case "hotkey": return [{ name: "key", input: { text: keyText(given.keys) } }];
    case "take_screenshot": return [];
    case "scroll": return [{ name: "scroll", input: { coordinate: point(given.x, given.y), scroll_direction: given.direction, scroll_amount: wheel(Number(given.magnitude_in_pixels ?? 300)) } }];
    default: return [{ name, input: {} }];
  }
}

class Gemini implements Brain {
  private history: object[] = [];
  private readonly address: string;
  private readonly headers: Record<string, string>;

  constructor(key: string, address = "https://generativelanguage.googleapis.com") {
    this.address = address;
    this.headers = { "x-goog-api-key": key };
  }

  async check() {
    await ask(`${this.address}/v1beta/models`, this.headers);
  }

  tell(text: string, image: string) {
    this.history.push({ type: "user_input", content: [{ type: "text", text }, { type: "image", data: image, mime_type: "image/jpeg" }] });
  }

  async think(model: string, rules: string, signal: AbortSignal): Promise<Turn> {
    const answer = await ask(`${this.address}/v1beta/interactions`, this.headers, {
      model, system_instruction: rules, input: this.history, tools: TOOLS, store: false, generation_config: { max_output_tokens: 8000 },
    }, signal);
    const steps: any[] = answer.steps ?? [];
    this.history.push(...steps);
    const calls: Call[] = [];
    let confirm: string | undefined;
    for (const step of steps) {
      if (step.type !== "function_call") continue;
      const given = step.arguments ?? {};
      if (given.safety_decision?.decision === "require_confirmation") confirm = given.safety_decision.explanation || "a safety check";
      if (step.name !== COMMAND.name) calls.push({ id: step.id, name: step.name, actions: translate(step.name, given), needsImage: step.name === "take_screenshot" });
      else calls.push({ id: step.id, name: step.name, actions: [], ...(typeof given.command === "string" ? { command: given.command } : { problem: "run_command needs a command" }) });
    }
    const usage = answer.usage ?? {}, read = usage.total_cached_tokens ?? 0;
    return {
      texts: steps.filter((step) => step.type === "model_output").flatMap((step) => step.content ?? []).flatMap((part: any) => (part.type === "text" ? [part.text] : [])), calls, confirm,
      usage: { input: (usage.total_input_tokens ?? 0) - read, read, written: 0, output: (usage.total_output_tokens ?? 0) + (usage.total_thought_tokens ?? 0) },
      end: calls.length ? "calls" : answer.status === "incomplete" ? "cut" : answer.status === "failed" ? "refused" : "done",
    };
  }

  report(results: Result[]) {
    for (const { call, text, images, failed } of results) {
      this.history.push({
        type: "function_result", name: call.name, call_id: call.id,
        result: [{ type: "text", text: JSON.stringify(failed ? { error: text } : { output: text || "OK" }) }, ...images.map((data) => ({ type: "image", data, mime_type: "image/jpeg" }))],
      });
    }
  }

  forget() {
    this.history = [];
  }
}

export const gemini: Provider = {
  name: "Gemini", maker: "Google", key: /^[\w.-]{20,300}$/, hint: "Copy it completely from Google AI Studio.",
  models: [
    { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", about: "cheap", price: { input: 0.3, read: 0.03, output: 2.5 } },
    { id: "gemini-helium", name: "Gemini Helium", about: "better and dearer", price: { input: 1.5, read: 0.075, output: 7.5 } },
  ],
  open: (key, address) => new Gemini(key, address),
};
