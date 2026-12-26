// Describes what every AI provider has to be able to do, so the helper can work with any of them.
export const SCREEN = { width: 1280, height: 800 };
export const COMMAND = {
  name: "run_command", description: "Runs a bash command in /home/pc and returns its output. It is stopped after 60 seconds, so start longer work in the background.",
  schema: { type: "object" as const, properties: { command: { type: "string" } }, required: ["command"], additionalProperties: false },
};

export interface Model {
  id: string;
  name: string;
  about: string;
  price: Price;
  longPrice?: Price & { from: number };
}

interface Price {
  input: number;
  read: number;
  output: number;
}

export interface Usage {
  input: number;
  read: number;
  written: number;
  output: number;
}

export interface Action {
  name: string;
  input: Record<string, unknown>;
}

export interface Call {
  id: string;
  name: string;
  actions: Action[];
  command?: string;
  problem?: string;
  needsImage?: boolean;
}

export interface Result {
  call: Call;
  text: string;
  images: string[];
  failed: boolean;
}

export interface Turn {
  texts: string[];
  calls: Call[];
  usage: Usage;
  end: "calls" | "done" | "cut" | "refused";
  confirm?: string;
}

export interface Brain {
  check(): Promise<void>;
  tell(text: string, image: string): void;
  think(model: string, rules: string, signal: AbortSignal): Promise<Turn>;
  report(results: Result[]): void;
  forget(): void;
}

export interface Provider {
  name: string;
  maker: string;
  key: RegExp;
  hint: string;
  models: Model[];
  open(key: string, address?: string): Brain;
}

export function costOf(model: Model, usage: Usage) {
  const { price, longPrice } = model;
  const rate = longPrice && usage.input + usage.read + usage.written > longPrice.from ? longPrice : price;
  return (usage.input * rate.input + usage.written * rate.input * 1.25 + usage.read * rate.read + usage.output * rate.output) / 1_000_000;
}

export class ServiceError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export async function ask(url: string, headers: Record<string, string>, body?: object, signal?: AbortSignal): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const limits = [AbortSignal.timeout(120_000), ...(signal ? [signal] : [])];
    try {
      const answer = await fetch(url, { method: body ? "POST" : "GET", headers: { ...headers, "Content-Type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.any(limits), redirect: "error" });
      const text = await answer.text();
      if (!answer.ok) throw new ServiceError(text.slice(0, 2000), answer.status);
      return JSON.parse(text);
    } catch (problem) {
      signal?.throwIfAborted();
      const status = problem instanceof ServiceError ? problem.status! : 0;
      if (attempt === 2 || (status && status < 500)) throw problem instanceof ServiceError ? problem : new ServiceError(String(problem));
      await new Promise((done) => setTimeout(done, 1000 * (attempt + 1)));
    }
  }
}

export const keyText = (keys: unknown) => {
  const list = (Array.isArray(keys) ? keys : [keys]).filter((key) => typeof key === "string" && key).map(String);
  return list.map((key) => (key.length === 1 ? (list.length > 1 ? key.toLowerCase() : key) : key.toLowerCase().replace(/^arrow/, "").replace(/^option$/, "alt").replace(/^f(\d+)$/, "F$1"))).join("+");
};

export const wheel = (pixels: number) => Math.max(1, Math.min(50, Math.round(Math.abs(pixels) / 100)));
