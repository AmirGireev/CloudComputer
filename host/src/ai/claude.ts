// Talks to Claude from Anthropic.
import Anthropic from "@anthropic-ai/sdk";
import { COMMAND, type Brain, type Call, type Provider, type Result, type Turn } from "./brain.ts";

const HALTED = "Not executed: an earlier computer action in this turn failed.";
const TOOLS: Anthropic.ToolUnion[] = [
  { type: "computer_toolset_20260801" },
  { name: COMMAND.name, description: COMMAND.description, input_schema: COMMAND.schema, cache_control: { type: "ephemeral" } },
];
const picture = (data: string) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } }) satisfies Anthropic.ImageBlockParam;

class Claude implements Brain {
  private history: Anthropic.MessageParam[] = [];
  private onScreen = new Set<string>();
  private readonly client: Anthropic;

  constructor(key: string, address = "https://api.anthropic.com") {
    this.client = new Anthropic({ apiKey: key, authToken: null, baseURL: address, timeout: 120_000 });
  }

  async check() {
    await this.client.models.list({ limit: 1 });
  }

  tell(text: string, image: string) {
    this.history.push({ role: "user", content: [{ type: "text", text }, picture(image)] });
  }

  async think(model: string, rules: string, signal: AbortSignal): Promise<Turn> {
    const answer = await this.client.messages.create({
      model, max_tokens: 8000, system: rules, tools: TOOLS, messages: this.history,
      cache_control: { type: "ephemeral" }, thinking: { type: "adaptive" }, output_config: { effort: "medium" },
    }, { signal });
    this.history.push({ role: "assistant", content: answer.content });
    this.onScreen.clear();
    const calls: Call[] = [];
    for (const block of answer.content) {
      if (block.type !== "tool_use") continue;
      const input = (block.input ?? {}) as Record<string, unknown>;
      if (block.toolset_name === "computer") {
        this.onScreen.add(block.id);
        calls.push({ id: block.id, name: block.name, actions: [{ name: block.name, input }] });
      } else if (block.name === COMMAND.name && typeof input.command === "string") calls.push({ id: block.id, name: block.name, actions: [], command: input.command });
      else calls.push({ id: block.id, name: block.name, actions: [], problem: "run_command needs a command" });
    }
    const { usage, stop_reason: reason } = answer;
    return {
      texts: answer.content.flatMap((block) => (block.type === "text" ? [block.text] : [])), calls,
      usage: { input: usage.input_tokens, read: usage.cache_read_input_tokens ?? 0, written: usage.cache_creation_input_tokens ?? 0, output: usage.output_tokens },
      end: reason === "tool_use" ? "calls" : reason === "refusal" ? "refused" : reason === "max_tokens" ? "cut" : "done",
    };
  }

  report(results: Result[]) {
    let halted = false;
    this.history.push({
      role: "user",
      content: results.map(({ call, text, images, failed }): Anthropic.ToolResultBlockParam => {
        const screen = this.onScreen.has(call.id);
        const base = { type: "tool_result" as const, tool_use_id: call.id, ...(screen && { toolset_name: "computer" as const }) };
        if (!failed) return { ...base, content: [...(text ? [{ type: "text" as const, text }] : []), ...images.map(picture)] };
        const content = halted && screen ? HALTED : text;
        halted ||= screen;
        return { ...base, is_error: true, content };
      }),
    });
  }

  forget() {
    this.history = [];
  }
}

export const claude: Provider = {
  name: "Claude", maker: "Anthropic", key: /^sk-ant-[\w-]{8,300}$/, hint: "It starts with sk-ant-.",
  models: [
    { id: "claude-haiku-5-5", name: "Haiku 5.5", about: "very cheap", price: { input: 0.1, read: 0.01, output: 0.5 }, longPrice: { from: 100_000, input: 0.5, read: 0.05, output: 2.5 } },
    { id: "claude-sonnet-5-6", name: "Sonnet 5.6", about: "better and dearer", price: { input: 2, read: 0.1, output: 10 } },
  ],
  open: (key, address) => new Claude(key, address),
};
