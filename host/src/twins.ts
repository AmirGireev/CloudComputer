// Lets the same PC live on several computers, run on one of them at a time and stay in the same state.
import { randomBytes } from "node:crypto";
import { createServer, request as ask, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { hostname } from "node:os";
import { pipeline } from "node:stream/promises";
import type { Twin } from "../../shared/protocol.ts";
import type { Agent } from "./agent.ts";
import { docker, finished, start } from "./docker.ts";
import type { Peers } from "./peers.ts";
import { cleanName, container, SHARED, type Pcs } from "./pcs.ts";
import type { Channel } from "./pipe.ts";
import { same, secret, shortId, type Store, type StoredPc, type StoredPerson } from "./store.ts";

const VERSION = 1, EVERY = 3 * 60_000, AGAIN = 30_000, VALID = 2 * 24 * 60 * 60_000, LAST = 5 * 60_000;
const BATCH = 100 * 1024 * 1024, FILES = 3000;
const CODE = /^cloud-pc-([\w-]{107,108})$/;

interface Entry {
  path: string;
  h: string | null;
}

interface PeerTwin {
  id: string;
  on: boolean;
  book: string;
  top: number;
  name: string;
}

export class Stale extends Error {}

export class Twins {
  onChange = () => {};
  signIn: (server: Server, channel: Channel, person: StoredPerson) => void = (_server, channel) => void channel.destroy();
  personOf: (request: IncomingMessage) => StoredPerson | null = () => null;
  address = () => "";
  web: Server | null = null;
  private offers = new Map<string, { token: string; until: number }>();
  private known = new Map<string, Map<string, PeerTwin>>();
  private work = new Map<string, Promise<unknown>>();
  private busy = new Map<string, string>();
  private gotten = new Map<string, number>();
  private sent = new Map<string, string>();
  private wake = new Set<() => void>();
  private leaving = new Set<string>();
  private joining = new Set<string>();
  private trouble = new Map<string, string>();
  private doors = new Map<string, Server>();
  private later = new Map<string, NodeJS.Timeout>();
  private readonly store: Store;
  private readonly pcs: Pcs;
  private readonly peers: Peers;

  constructor(store: Store, pcs: Pcs, peers: Peers) {
    this.store = store;
    this.pcs = pcs;
    this.peers = peers;
    peers.friends = () => this.all().flatMap((pc) => this.others(pc).map((member) => ({ key: member.key, twin: pc.twin!.id })));
    peers.welcome = () => [...this.offers.values()].some((offer) => offer.until > Date.now());
    peers.notes = () => this.all().map((pc) => ({ twin: pc.twin!.id, note: { address: this.address(), book: pc.twin!.book, top: pc.twin!.top, on: this.isOn(pc) } }));
    peers.onLink = (key) => {
      void this.say(key);
      this.onChange();
    };
    peers.onLost = (key) => {
      this.known.delete(key);
      this.sent.delete(key);
      for (const door of [...this.doors]) if (door[0].startsWith(key)) this.shut(door[0]);
      this.nudge();
      this.onChange();
    };
    peers.onChannel = (key, channel) => void this.answer(key, channel).catch((problem: Error) => channel.end(JSON.stringify({ error: problem.message })));
    pcs.beforeOn = (pc, anyway) => this.beforeOn(pc, anyway);
    pcs.beforeOff = (pc, agent) => this.beforeOff(pc, agent);
    pcs.onRemove = (pc) => this.leave(pc);
    setInterval(() => void this.round(), EVERY).unref();
  }

  start() {
    if (this.all().length) void this.peers.start().catch(() => {});
  }

  private all() {
    return Object.values(this.store.state.pcs).filter((pc) => pc.twin);
  }

  private find(id: unknown, key: string) {
    const pc = this.all().find((pc) => pc.twin!.id === id);
    return pc && this.others(pc).some((member) => member.key === key) ? pc : undefined;
  }

  private others(pc: StoredPc) {
    return pc.twin!.members.filter((member) => member.key !== pc.twin!.me);
  }

  private nameOf(pc: StoredPc, key: string) {
    return pc.twin!.members.find((member) => member.key === key)?.name ?? "the other computer";
  }

  private isOn(pc: StoredPc) {
    return ["on", "starting"].includes(this.pcs.state(pc.id)?.status) && !this.leaving.has(pc.id);
  }

  private say(only?: string) {
    const twins = (key: string) => this.all().filter((pc) => this.others(pc).some((member) => member.key === key))
      .map((pc) => ({ id: pc.twin!.id, on: this.isOn(pc), book: pc.twin!.book, top: pc.twin!.top, name: pc.name }));
    const keys = only ? [only] : [...new Set(this.peers.friends().map((friend) => friend.key))];
    void this.peers.tell();
    return Promise.allSettled(keys.filter((key) => this.peers.online(key)).map(async (key) => {
      const list = twins(key), text = JSON.stringify(list);
      if (!only && this.sent.get(key) === text) return;
      this.sent.set(key, text);
      const { seen } = await this.peers.ask<{ seen: Record<string, { book: string; top: number }> }>(key, { op: "state", version: VERSION, twins: list });
      for (const pc of this.all()) if (seen?.[pc.twin!.id]?.book === pc.twin!.book) this.gotten.set(`${key}/${pc.id}`, seen[pc.twin!.id]!.top);
    }));
  }

  changed() {
    if (this.all().length) void this.say();
  }

  private nudge() {
    for (const wake of [...this.wake]) wake();
  }

  private queue<T>(pc: StoredPc, work: () => Promise<T>) {
    const next = (this.work.get(pc.id) ?? Promise.resolve()).catch(() => {}).then(work);
    this.work.set(pc.id, next.catch(() => {}));
    return next;
  }

  private set(pc: StoredPc, text: string) {
    if (text) this.busy.set(pc.id, text);
    else this.busy.delete(pc.id);
    this.onChange();
  }

  view(pc: StoredPc): Twin | null {
    if (!pc.twin) return null;
    const { owner, me, at, first } = pc.twin;
    return {
      mine: owner === me, busy: this.busy.get(pc.id) ?? "", at, first: first === true, beside: pc.twin.beside ?? [], problem: this.trouble.get(pc.id) ?? "",
      others: this.others(pc).map(({ key, name }) => ({ key, name, online: this.peers.online(key), on: this.known.get(key)?.get(pc.twin!.id)?.on === true })),
    };
  }

  private name() {
    const host = Object.values(this.store.state.people).find((person) => person.host && person.name !== "Host");
    return host?.name ?? cleanName(hostname(), "Computer");
  }

  async offer(id: string) {
    const pc = this.pcs.get(id);
    if (pc.parent) throw new Error("Only the main PC can live on several computers, not a copy.");
    if (pc.twin && pc.twin.owner !== pc.twin.me) throw new Error("Only the person who shared this PC can give it to others.");
    const me = await this.peers.key();
    if (!pc.twin) {
      pc.twin = { id: randomBytes(32).toString("hex"), owner: me, me, members: [{ key: me, name: this.name() }], seen: {}, book: "", top: 0, at: Date.now() };
      this.store.save();
      void this.queue(pc, () => this.scan(pc)).catch(() => {});
    }
    const token = randomBytes(16);
    this.offers.set(id, { token: token.toString("hex"), until: Date.now() + VALID });
    this.onChange();
    void this.peers.tell();
    return `cloud-pc-${Buffer.concat([Buffer.from(me, "hex"), Buffer.from(pc.twin.id, "hex"), token]).toString("base64url")}`;
  }

  isCode(text: string) {
    return CODE.test(text.trim());
  }

  async join(text: string, by: string) {
    const data = Buffer.from(CODE.exec(text.trim())?.[1] ?? "", "base64url");
    if (data.length !== 80) throw new Error("This code is not complete. Copy it again.");
    const key = data.subarray(0, 32).toString("hex"), twin = data.subarray(32, 64).toString("hex"), token = data.subarray(64).toString("hex");
    const known = this.all().find((pc) => pc.twin!.id === twin);
    if (known) return { id: known.id, failed: [] };
    const me = await this.peers.key();
    if (me === key) throw new Error("This code is for the other person. This PC is already on this computer.");
    if (!(await this.peers.reach({ key, twin }))) throw new Error("The other computer cannot be reached. Cloud-PC has to be open there. If it is, one of you can turn on the internet link and you try again.");
    this.joining.add(twin);
    const answer = await this.peers.ask(key, { op: "pair", version: VERSION, twin, token, name: this.name() }).catch((problem) => {
      this.joining.delete(twin);
      throw problem;
    });
    const id = shortId();
    this.pcs.add({
      id, name: cleanName(answer.name, "Shared PC"), root: id, parent: null, image: this.pcs.newest(), token: secret(), invite: secret(), createdBy: by, createdAt: Date.now(),
      twin: { id: twin, owner: key, me, members: answer.members, seen: {}, book: "", top: 0, at: 0, first: true },
    });
    this.joining.delete(twin);
    void this.say(key);
    void this.pull(this.pcs.get(id), key).catch(() => {});
    return { id, failed: [] };
  }

  async removeMember(id: string, key: string) {
    const pc = this.pcs.get(id);
    if (!pc.twin || pc.twin.owner !== pc.twin.me) throw new Error("Only the person who shared this PC can do that.");
    await this.peers.ask(key, { op: "gone", twin: pc.twin.id }, 5000).catch(() => {});
    this.without(pc, key);
    for (const other of this.others(pc)) void this.peers.ask(other.key, { op: "members", twin: pc.twin.id, members: pc.twin.members }).catch(() => {});
  }

  removePerson(person: StoredPerson) {
    if (person.computer) for (const pc of this.all()) if (pc.twin!.owner === pc.twin!.me && this.others(pc).some((member) => member.key === person.computer)) void this.removeMember(pc.id, person.computer).catch(() => {});
  }

  private without(pc: StoredPc, key: string) {
    pc.twin!.members = pc.twin!.members.filter((member) => member.key !== key);
    delete pc.twin!.seen[key];
    this.known.get(key)?.delete(pc.twin!.id);
    for (const person of Object.values(this.store.state.people)) if (person.computer === key) person.roots = person.roots.filter((root) => root !== pc.id);
    if (!this.peers.friends().some((friend) => friend.key === key)) this.peers.drop(key);
    this.store.save();
    this.nudge();
    this.onChange();
  }

  private alone(pc: StoredPc) {
    const keys = this.others(pc).map((member) => member.key);
    delete pc.twin;
    this.offers.delete(pc.id);
    this.set(pc, "");
    for (const key of keys) if (!this.peers.friends().some((friend) => friend.key === key)) this.peers.drop(key);
    this.store.save();
    this.nudge();
    this.onChange();
  }

  private async leave(pc: StoredPc) {
    if (!pc.twin) return;
    const { id } = pc.twin, keys = this.others(pc).map((member) => member.key);
    await Promise.allSettled(keys.map((key) => this.peers.ask(key, { op: "gone", twin: id }, 5000)));
    this.alone(pc);
  }

  private personFor(pc: StoredPc, key: string) {
    let person = Object.values(this.store.state.people).find((known) => known.computer === key);
    person ??= this.store.addPerson(this.nameOf(pc, key), false, pc.id).person;
    person.computer = key;
    if (!person.roots.includes(pc.id)) person.roots.push(pc.id);
    this.store.save();
    return person;
  }

  private async answer(key: string, channel: Channel) {
    const m = channel.about, tell = (value: object = {}) => void channel.end(JSON.stringify(value));
    if (m.op !== "web") channel.resume();
    if (m.version !== undefined && m.version !== VERSION) throw new Error("Both computers need the same version of Cloud-PC.");
    if (m.op === "pair") {
      const pc = this.all().find((pc) => pc.twin!.id === m.twin), offer = pc && this.offers.get(pc.id);
      if (!pc || !offer || offer.until < Date.now() || !same(offer.token, String(m.token))) throw new Error("This code no longer works. Ask for a new one.");
      this.offers.delete(pc.id);
      pc.twin!.members = [...pc.twin!.members.filter((member) => member.key !== key), { key, name: cleanName(m.name, "Friend") }];
      this.personFor(pc, key);
      for (const other of this.others(pc)) if (other.key !== key) void this.peers.ask(other.key, { op: "members", twin: pc.twin!.id, members: pc.twin!.members }).catch(() => {});
      this.onChange();
      tell({ name: pc.name, members: pc.twin!.members });
      return void this.say(key);
    }
    if (m.op === "state") {
      const list = (Array.isArray(m.twins) ? m.twins : []) as PeerTwin[];
      this.known.set(key, new Map(list.map((twin) => [twin.id, twin])));
      const gone = list.map((twin) => twin.id).filter((id) => !this.find(id, key) && !this.joining.has(id));
      tell({ seen: Object.fromEntries(this.all().filter((pc) => this.find(pc.twin!.id, key)).map((pc) => [pc.twin!.id, pc.twin!.seen[key]])) });
      for (const id of gone) void this.peers.ask(key, { op: "gone", twin: id }).catch(() => {});
      for (const twin of list) {
        const pc = this.find(twin.id, key);
        if (!pc) continue;
        if (key === pc.twin!.owner && twin.name !== pc.name) this.pcs.rename(pc.id, cleanName(twin.name, pc.name));
        void this.pull(pc, key).catch(() => {});
      }
      this.nudge();
      return this.onChange();
    }
    const pc = this.find(m.twin, key);
    if (!pc) throw new Error("This PC is no longer shared with you.");
    if (m.op === "claim") {
      const mine = this.isOn(pc);
      return tell({ on: mine });
    }
    if (m.op === "gone") {
      if (key === pc.twin!.owner) this.alone(pc);
      else if (pc.twin!.owner === pc.twin!.me) await this.removeMember(pc.id, key);
      return tell();
    }
    if (m.op === "members") {
      if (key === pc.twin!.owner && Array.isArray(m.members)) {
        const before = this.others(pc).map((member) => member.key);
        pc.twin!.members = m.members.map((member: any) => ({ key: String(member.key), name: cleanName(member.name, "Friend") }));
        for (const old of before) if (!pc.twin!.members.some((member) => member.key === old)) this.without(pc, old);
        this.store.save();
        this.peers.look();
        this.onChange();
      }
      return tell();
    }
    if (m.op === "seen") {
      if (m.book === pc.twin!.book) this.gotten.set(`${key}/${pc.id}`, Number(m.top));
      this.nudge();
      return tell();
    }
    if (m.op === "changes") {
      const agent = await this.pcs.quiet(pc.id);
      const news = await agent.call<{ book: string; top: number; entries: Entry[] }>({ op: "since", number: m.book === pc.twin!.book ? Number(m.top) || 0 : 0 }, 120_000);
      return tell({ ...news, programs: await agent.call<string[]>({ op: "newPackages", name: "image" }) });
    }
    if (m.op === "files") {
      await this.pcs.quiet(pc.id);
      const child = start(["exec", "-i", container(pc.id), "tar", "--no-recursion", "--ignore-failed-read", "--null", "-cf", "-", "-T", "-"]);
      const stop = this.pcs.holdQuiet(pc.id);
      child.stdin.on("error", () => {});
      child.stdin.end((m.paths as string[]).map((path) => `${path}\0`).join(""));
      await Promise.allSettled([pipeline(child.stdout, channel), finished(child, [0, 1, 2])]);
      child.kill();
      return stop();
    }
    if (m.op === "web" && this.web) return this.signIn(this.web, channel, this.personFor(pc, key));
    throw new Error("Not found.");
  }

  private async scan(pc: StoredPc, using?: Agent) {
    const agent = using ?? (await this.pcs.quiet(pc.id));
    const diff = await docker(["diff", container(pc.id)]);
    const paths = diff.split("\n").filter((line) => SHARED.test(line)).map((line) => line.slice(2));
    const { book, top } = await agent.call<{ book: string; top: number }>({ op: "scan", paths }, 600_000);
    if (!pc.twin || (pc.twin.book === book && pc.twin.top === top)) return;
    Object.assign(pc.twin, { book, top });
    this.store.save();
    this.changed();
  }

  private async round() {
    for (const pc of this.all()) if (this.pcs.state(pc.id).agent) await this.queue(pc, () => this.scan(pc)).catch(() => {});
  }

  private behind(pc: StoredPc, key: string) {
    const theirs = this.known.get(key)?.get(pc.twin!.id), seen = pc.twin!.seen[key];
    return !!theirs?.book && (theirs.book !== seen?.book || theirs.top !== seen.top);
  }

  pull(pc: StoredPc, key: string) {
    return this.queue(pc, async () => {
      if (!pc.twin || !this.peers.online(key) || !this.behind(pc, key)) return;
      clearTimeout(this.later.get(pc.id));
      this.set(pc, `Getting changes from ${this.nameOf(pc, key)}`);
      const free = this.pcs.holdQuiet(pc.id);
      try {
        await this.fetch(pc, key);
        this.trouble.delete(pc.id);
      } catch (problem) {
        if (pc.twin) this.trouble.set(pc.id, (problem as Error).message.split("\n")[0]!);
        this.later.set(pc.id, setTimeout(() => void this.pull(pc, key).catch(() => {}), AGAIN).unref());
        throw problem;
      } finally {
        free();
        this.set(pc, "");
      }
    });
  }

  private async fetch(pc: StoredPc, key: string) {
    const agent = await this.pcs.quiet(pc.id), twin = pc.twin!, from = this.nameOf(pc, key);
    await this.scan(pc, agent);
    const { book, top, entries, programs } = await this.peers.ask<{ book: string; top: number; entries: Entry[]; programs: string[] }>(key, { op: "changes", twin: twin.id, ...twin.seen[key] }, 180_000);
    const needed = await agent.call<{ path: string; size: number }[]>({ op: "weigh", entries }, 120_000);
    const total = needed.reduce((sum, file) => sum + file.size, 0), byPath = new Map(entries.map((entry) => [entry.path, entry]));
    let skipped = 0, done = 0;
    const beside: string[] = [];
    const absorb = async (folder: string, list: Entry[]) => {
      const result = await agent.call<{ skipped: number; beside: string[] }>({ op: "absorb", folder, entries: list, mine: this.nameOf(pc, twin.me), theirs: from }, 600_000);
      skipped += result.skipped;
      beside.push(...result.beside);
    };
    while (needed.length) {
      const batch: string[] = [];
      let size = 0;
      while (needed.length && batch.length < FILES && (!batch.length || size + needed[0]!.size < BATCH)) {
        const next = needed.shift()!;
        batch.push(next.path);
        size += next.size;
      }
      const folder = `/var/lib/cloudpc/merge-${shortId()}`;
      try {
        const target = start(["exec", "-i", container(pc.id), "sh", "-c", 'mkdir -p "$1" && tar -xf - -C "$1"', "sh", folder]);
        const source = this.peers.channel(key, { op: "files", twin: twin.id, paths: batch });
        source.end();
        source.on("data", (part: Buffer) => {
          done += part.length;
          const text = `Getting changes from ${from}${total > 20e6 ? `, ${Math.min(99, Math.floor((done / total) * 100))} %` : ""}`;
          if (this.busy.get(pc.id) !== text) this.set(pc, text);
        });
        target.stdout.resume();
        await Promise.all([pipeline(source, target.stdin), finished(target)]);
        await absorb(folder, batch.map((path) => byPath.get(path)!));
      } finally {
        await agent.call({ op: "clean", folder }, 120_000).catch(() => {});
      }
      for (const path of batch) byPath.delete(path);
    }
    await absorb("/nowhere", [...byPath.values()]);
    const missing = programs.filter(Boolean);
    if (missing.length) {
      const present = await agent.call<string[]>({ op: "installed" });
      const wanted = missing.filter((name) => !present.includes(name) && !twin.refused?.includes(name));
      if (wanted.length) {
        this.set(pc, `Installing ${wanted.length === 1 ? wanted[0] : `${wanted.length} programs`}`);
        const { failed } = await agent.call<{ failed: string[] }>({ op: "install", packages: wanted }, 1_800_000);
        if (failed.length) twin.refused = [...(twin.refused ?? []), ...failed];
      }
    }
    await this.scan(pc, agent);
    if (beside.length) twin.beside = [...new Set([...(twin.beside ?? []), ...beside])].slice(-20);
    if (skipped) {
      this.later.set(pc.id, setTimeout(() => void this.pull(pc, key).catch(() => {}), AGAIN).unref());
      return this.store.save();
    }
    twin.seen[key] = { book, top };
    twin.at = Date.now();
    delete twin.first;
    this.store.save();
    await this.peers.ask(key, { op: "seen", twin: twin.id, book, top }).catch(() => {});
  }

  private async beforeOn(pc: StoredPc, anyway: boolean) {
    if (!pc.twin) return;
    const others = this.others(pc);
    for (const { key, name } of others.filter((other) => this.peers.online(other.key))) {
      const answer = await this.peers.ask(key, { op: "claim", twin: pc.twin.id }, 10_000).catch(() => null);
      if (answer?.on) throw new Error(`${pc.name} is already on at ${name}. Join it there.`);
      if (this.behind(pc, key)) await this.pull(pc, key).catch((problem: Error) => {
        if (!anyway) throw new Stale(`The newest changes from ${name} did not arrive: ${problem.message}`);
      });
    }
    if (pc.twin.first) throw new Error(`${pc.name} is still being copied to this computer. That has to finish once before it can start here.`);
    if (anyway) return;
    const away = others.filter((other) => !this.peers.online(other.key));
    const notes = await Promise.all(away.map(async (other) => ({ ...other, note: await this.peers.read({ key: other.key, twin: pc.twin!.id }).catch(() => null) })));
    for (const { key, name, note } of notes) {
      const seen = pc.twin.seen[key];
      if (note && !note.on && (!note.book || (note.book === seen?.book && note.top === seen.top))) continue;
      throw new Stale(note ? `${name} worked on it and those changes are not here yet.` : `${name}'s computer cannot be reached, so nobody can check whether something newer exists there.`);
    }
  }

  private async beforeOff(pc: StoredPc, agent: Agent) {
    if (!pc.twin) return;
    this.leaving.add(pc.id);
    try {
      await this.queue(pc, () => this.scan(pc, agent));
      const { top } = pc.twin, end = Date.now() + LAST;
      await this.say();
      for (;;) {
        const missing = this.others(pc).filter(({ key }) => this.peers.online(key) && (this.gotten.get(`${key}/${pc.id}`) ?? 0) < top);
        if (!missing.length || Date.now() > end || !pc.twin) return;
        this.pcs.note(pc.id, `Sending the last changes to ${missing.map((member) => member.name).join(", ")}`);
        await new Promise<void>((done) => {
          const timer = setTimeout(finish, 3000), wake = this.wake;
          function finish() {
            clearTimeout(timer);
            wake.delete(finish);
            done();
          }
          wake.add(finish);
        });
      }
    } catch {
    } finally {
      this.leaving.delete(pc.id);
    }
  }

  async door(id: string) {
    const pc = this.pcs.get(id), there = pc.twin && this.others(pc).find(({ key }) => this.known.get(key)?.get(pc.twin!.id)?.on && this.peers.online(key));
    if (!there) throw new Error("It is not running on another computer right now.");
    const place = `${there.key}/${pc.twin!.id}`, open = this.doors.get(place);
    if (open) return (open.address() as AddressInfo).port;
    const about = { op: "web", twin: pc.twin!.id };
    const forward = (request: IncomingMessage) => {
      const { cookie, ...headers } = request.headers;
      return ask({ method: request.method, path: request.url, headers, createConnection: () => this.peers.channel(there.key, about) as any });
    };
    const allowed = (request: IncomingMessage) => this.personOf(request)?.host === true;
    const server = createServer((request, response: ServerResponse) => {
      if (!allowed(request)) return void response.writeHead(403).end();
      const far = forward(request);
      far.on("response", (answer) => {
        delete answer.headers["set-cookie"];
        response.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(response);
      });
      far.on("error", () => (response.headersSent ? response.destroy() : response.writeHead(502, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "The other computer cannot be reached." }))));
      response.on("close", () => far.destroy());
      request.pipe(far);
    });
    server.requestTimeout = 0;
    server.on("upgrade", (request, socket, head) => {
      if (!allowed(request)) return void socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      const far = forward(request);
      socket.on("error", () => far.destroy());
      far.on("error", () => socket.destroy());
      far.on("response", () => socket.destroy());
      far.on("upgrade", (answer, stream, first) => {
        const lines = Object.entries(answer.headers).map(([name, value]) => `${name}: ${value}`);
        socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`);
        if (first.length) socket.write(first);
        if (head.length) stream.write(head);
        stream.on("error", () => socket.destroy()).on("close", () => socket.destroy());
        socket.on("close", () => stream.destroy());
        stream.pipe(socket);
        socket.pipe(stream);
      });
      far.end();
    });
    await new Promise<void>((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done));
    this.doors.set(place, server);
    return (server.address() as AddressInfo).port;
  }

  localId(twin: string) {
    return this.all().find((pc) => pc.twin!.id === twin)?.id;
  }

  private shut(place: string) {
    const server = this.doors.get(place);
    this.doors.delete(place);
    server?.close();
    server?.closeAllConnections();
  }
}
