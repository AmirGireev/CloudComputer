// Plays a person in the browser for the live tests.
import { execFileSync } from "node:child_process";
import WebSocket from "ws";
import { PACKET } from "../../shared/protocol.ts";

export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
export const inside = (pc: string, script: string) => execFileSync("docker", ["exec", "-u", "pc", `cloudpc-${pc}`, "sh", "-c", script], { encoding: "utf8" });

export async function step<T>(name: string, work: () => Promise<T>) {
  const start = performance.now();
  try {
    const value = await work();
    console.log(`ok    ${name} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
    return value;
  } catch (problem) {
    console.log(`FAIL  ${name}\n${(problem as Error).stack}`);
    process.exitCode = 1;
    throw problem;
  }
}

export async function until<T>(what: string, look: () => T | Promise<T>, limit = 25_000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    const value = await look();
    if (value) return value;
    await wait(60);
  }
  throw new Error(`Waited too long for ${what}`);
}

export class Guest {
  cookie = "";
  state: any = null;
  at: any = null;
  cursors: any[] = [];
  clip = "";
  lost = "";
  thumbs = new Set<string>();
  shapes = 0;
  packets: { kind: number; key: boolean; size: number; time: number }[] = [];
  socket!: WebSocket;
  readonly base: string;

  constructor(base: string) {
    this.base = base;
  }

  async request(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const raw = typeof body === "string" || body instanceof Uint8Array;
    const response = await fetch(this.base + path, {
      method, redirect: "manual",
      headers: { cookie: this.cookie, ...(raw ? {} : { "Content-Type": "application/json" }), ...extra },
      body: (body === undefined ? undefined : raw ? body : JSON.stringify(body)) as BodyInit,
    });
    const set = response.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!;
    return response;
  }

  async api(method: string, path: string, body?: unknown) {
    const response = await this.request(method, `/api/${path}`, body);
    const value: any = await response.json();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${value.error}`);
    return value;
  }

  async connect() {
    this.socket = new WebSocket(`${this.base.replace("http", "ws")}/live`, { headers: { cookie: this.cookie, origin: this.base } });
    this.socket.on("message", (packet: Buffer, binary: boolean) => {
      if (binary) return void this.packets.push({ kind: packet[0]!, key: packet[1] === 1, size: packet.length, time: performance.now() });
      const message = JSON.parse(packet.toString());
      if (message.t === "state") this.state = message;
      if (message.t === "at") this.at = message;
      if (message.t === "size") Object.assign(this.at, { width: message.width, height: message.height });
      if (message.t === "cursors") this.cursors = message.list;
      if (message.t === "shape") this.shapes++;
      if (message.t === "thumb") this.thumbs.add(`${message.screen}/${message.part}`);
      if (message.t === "clip") this.clip = message.text;
      if (message.t === "lost") this.lost = message.reason;
    });
    await new Promise((done, fail) => this.socket.once("open", done).once("error", fail));
    this.send({ t: "thumbs", on: true });
  }

  send(message: object) {
    this.socket.send(JSON.stringify(message));
  }

  async enter(pc: string, width = 1280, height = 800, codec = "h264", part?: number | "new") {
    this.at = null;
    this.packets = [];
    this.send({ t: "codec", codec });
    this.send({ t: "enter", pc, width, height, phone: false, part });
    return this.arrive();
  }

  async view(pc: string, screen: number, part?: number) {
    this.at = null;
    this.packets = [];
    this.send({ t: "view", pc, screen, part });
    return this.arrive();
  }

  async arrive() {
    await until("the screen", () => this.at);
    await until("the first picture", () => this.packets.some((p) => p.kind !== PACKET.audio));
    return this.at.screen as number;
  }

  click(x: number, y: number) {
    this.send({ t: "pointer", x, y, buttons: 1 });
    this.send({ t: "pointer", x, y, buttons: 0 });
  }

  key(sym: number) {
    this.send({ t: "key", sym, down: true });
    this.send({ t: "key", sym, down: false });
  }

  async type(text: string, pace = 40) {
    for (const char of text) {
      this.key(char === "\n" ? 0xff0d : char.charCodeAt(0));
      await wait(pace);
    }
  }
}
