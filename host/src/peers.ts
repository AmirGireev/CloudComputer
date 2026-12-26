// Finds the computers of friends over the internet and keeps an encrypted connection to them.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Duplex } from "node:stream";
import type DHT from "hyperdht";
import type { KeyPair, Listener, Secure } from "hyperdht";
import { createWebSocketStream, WebSocket } from "ws";
import { Channel, Pipe } from "./pipe.ts";

const BEAT = 5000, SILENCE = 20_000, REACH = 25_000, RETRY = 20_000, REPEAT = 30 * 60_000;

export interface Note {
  address: string;
  book: string;
  top: number;
  on: boolean;
}

export interface Friend {
  key: string;
  twin: string;
}

interface Link {
  secure: Secure;
  pipe: Pipe;
}

const digest = (...parts: string[]) => createHash("sha256").update(parts.join("/")).digest();

function lock(secret: string, value: object) {
  const start = randomBytes(12), cipher = createCipheriv("aes-256-gcm", digest(secret, "note"), start);
  return Buffer.concat([start, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]);
}

function unlock(secret: string, data: Buffer) {
  const cipher = createDecipheriv("aes-256-gcm", digest(secret, "note"), data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString());
}

export class Peers {
  friends: () => Friend[] = () => [];
  welcome: () => boolean = () => false;
  notes: () => { twin: string; note: Note }[] = () => [];
  onLink = (_key: string) => {};
  onLost = (_key: string) => {};
  onChannel = (_key: string, _channel: Channel) => {};
  private links = new Map<string, Link>();
  private trying = new Set<string>();
  private node: DHT | null = null;
  private Node: typeof DHT | null = null;
  private listener: Listener | null = null;
  private keys: KeyPair | null = null;
  private starting: Promise<void> | null = null;
  private timers: NodeJS.Timeout[] = [];
  private told = "";
  private readonly seed: () => string;
  private readonly bootstrap: { host: string; port: number }[] | undefined;

  constructor(seed: () => string, bootstrap?: { host: string; port: number }[]) {
    this.seed = seed;
    this.bootstrap = bootstrap;
  }

  start() {
    this.starting ??= this.open().catch((problem) => {
      this.starting = null;
      throw problem;
    });
    return this.starting;
  }

  private async open() {
    this.Node = (await import("hyperdht")).default;
    this.told = "";
    this.keys = this.Node.keyPair(Buffer.from(this.seed(), "hex"));
    this.node = new this.Node(this.bootstrap ? { bootstrap: this.bootstrap } : {});
    this.listener = this.node.createServer({ firewall: (key) => !this.knows(key.toString("hex")) }, (secure) => void this.accept(secure, false));
    this.timers.push(setInterval(() => this.look(), RETRY), setInterval(() => (this.told = ""), REPEAT));
    for (const timer of this.timers) timer.unref();
    await this.listener.listen(this.keys);
    this.look();
  }

  async stop() {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    for (const { secure } of this.links.values()) secure.destroy();
    await this.node?.destroy({ force: true }).catch(() => {});
    this.node = null;
    this.starting = null;
  }

  async key() {
    await this.start();
    return this.keys!.publicKey.toString("hex");
  }

  private knows(key: string) {
    return this.welcome() || this.friends().some((friend) => friend.key === key);
  }

  online(key: string) {
    return this.links.has(key);
  }

  look() {
    if (!this.keys) return;
    const own = this.keys.publicKey.toString("hex");
    for (const friend of this.friends()) if (!this.links.has(friend.key)) void this.reach(friend, own < friend.key).catch(() => {});
    void this.tell();
  }

  async reach(friend: Friend, direct = true) {
    await this.start();
    if (this.links.has(friend.key)) return true;
    if (this.trying.has(friend.key)) return false;
    this.trying.add(friend.key);
    try {
      if (direct && (await this.accept(this.node!.connect(Buffer.from(friend.key, "hex"), { keyPair: this.keys! }), true, friend.key))) return true;
      const address = (await this.read(friend))?.address;
      if (!address || this.links.has(friend.key)) return this.links.has(friend.key);
      const socket = new WebSocket(`${address.replace(/^http/, "ws")}/peer`, { handshakeTimeout: 10_000, perMessageDeflate: false });
      return await this.wrap(createWebSocketStream(socket), true, friend.key);
    } finally {
      this.trying.delete(friend.key);
    }
  }

  async wrap(raw: Duplex, first: boolean, expected?: string) {
    if (!this.keys) return (raw.destroy(), false);
    raw.on("error", () => {});
    const { default: Stream } = await import("@hyperswarm/secret-stream");
    return this.accept(new Stream(first, raw, { keyPair: this.keys }), first, expected);
  }

  private async accept(secure: Secure, first: boolean, expected?: string) {
    secure.on("error", () => {});
    const timer = setTimeout(() => secure.destroy(), REACH);
    const opened = await secure.opened.catch(() => false);
    clearTimeout(timer);
    const key = opened ? secure.remotePublicKey.toString("hex") : "";
    if (!opened || secure.destroyed || (expected && key !== expected) || !this.knows(key) && !expected) return (secure.destroy(), false);
    secure.setKeepAlive(BEAT);
    secure.setTimeout(SILENCE);
    const link: Link = { secure, pipe: new Pipe(secure, first) }, old = this.links.get(key);
    link.pipe.onChannel = (channel) => this.onChannel(key, channel);
    this.links.set(key, link);
    old?.secure.destroy();
    secure.on("close", () => {
      if (this.links.get(key) !== link) return;
      this.links.delete(key);
      this.onLost(key);
    });
    this.onLink(key);
    return true;
  }

  channel(key: string, about: object) {
    const link = this.links.get(key);
    if (!link) throw new Error("The other computer cannot be reached.");
    return link.pipe.open(about);
  }

  async ask<T = Record<string, any>>(key: string, about: object, wait = 60_000): Promise<T> {
    const channel = this.channel(key, about), parts: Buffer[] = [];
    channel.end();
    const timer = setTimeout(() => channel.destroy(), wait);
    try {
      for await (const part of channel) parts.push(part);
    } catch {
      throw new Error("The other computer did not answer.");
    } finally {
      clearTimeout(timer);
    }
    const answer = JSON.parse(Buffer.concat(parts).toString() || "{}");
    if (answer.error) throw new Error(answer.error);
    return answer;
  }

  drop(key: string) {
    this.links.get(key)?.secure.destroy();
  }

  private keysFor(friend: Friend) {
    return this.Node!.keyPair(digest(friend.twin, friend.key, "note"));
  }

  async read(friend: Friend): Promise<Note | null> {
    await this.start();
    const found = await Promise.race([this.node!.mutableGet(this.keysFor(friend).publicKey, { latest: true }).catch(() => null), new Promise<null>((done) => setTimeout(done, 12_000, null))]);
    try {
      return found && unlock(friend.twin, Buffer.from(found.value));
    } catch {
      return null;
    }
  }

  async tell() {
    if (!this.node || !this.keys) return;
    const key = this.keys.publicKey.toString("hex"), notes = this.notes(), text = JSON.stringify(notes);
    if (text === this.told) return;
    this.told = text;
    const done = await Promise.allSettled(notes.map(({ twin, note }) => this.node!.mutablePut(this.keysFor({ twin, key }), lock(twin, note), { seq: Math.floor(Date.now() / 1000) })));
    if (done.some((result) => result.status === "rejected") && this.told === text) this.told = "";
  }
}
