// Connects browsers to screens and passes on video, input and mouse pointers.
import type { WebSocket } from "ws";
import { PACKET, type Codec, type Pc, type Person, type Helper, type HostSettings, type ScreenInfo, type Sharing, type ToClient, type ToServer } from "../../shared/protocol.ts";
import type { Agent } from "./agent.ts";
import { helperOf, type Desk } from "./helper.ts";
import type { Pcs } from "./pcs.ts";
import type { Store, StoredPc, StoredPerson } from "./store.ts";

const BUSY = 1_500_000, CALM = 200_000;
const SECOND = 100, SECOND_STAYS = 4000;

interface Client {
  ws: WebSocket;
  person: StoredPerson;
  at: { pc: string; screen: number; second: boolean } | null;
  codec: Codec;
  sound: boolean;
  thumbs: boolean;
  needsKey: boolean;
  phone: boolean;
  alive: boolean;
}

interface OpenScreen extends ScreenInfo {
  streams: [string, string];
  keyAsked: [number, number];
  keyLater: [NodeJS.Timeout?, NodeJS.Timeout?];
  thumb: string;
}

const pcsUse = (screens: Map<string, Map<number, OpenScreen>>, person: string) => [...screens.values()].some((open) => [...open.values()].some((screen) => screen.person === person));
const clamp = (value: unknown, low: number, high: number) => Math.max(low, Math.min(high, Math.round(Number(value) || 0)));

export class Rooms implements Desk {
  helper: (person: string) => Helper | null = () => null;
  sharing: () => Sharing = () => ({ home: false, internet: "off", problem: "" });
  settings: () => HostSettings | null = () => null;
  private clients = new Set<Client>();
  private screens = new Map<string, Map<number, OpenScreen>>();
  private pointers = new Map<string, { person: string; x: number; y: number; down: boolean; second: boolean }>();
  private movedAt = new Set<string>();
  private stateTimer: NodeJS.Timeout | null = null;
  private readonly store: Store;
  private readonly pcs: Pcs;

  constructor(store: Store, pcs: Pcs) {
    this.store = store;
    this.pcs = pcs;
    pcs.onChange = () => this.changed();
    pcs.onAgent = (pc, agent) => this.attach(pc, agent);
    pcs.onGone = (id) => {
      this.screens.delete(id);
      for (const client of this.clients) if (client.at?.pc === id) this.lose(client, "This PC was turned off.");
      this.changed();
    };
    setInterval(() => this.sendPointers(), 33).unref();
    setInterval(() => void this.sendThumbs(), 4000).unref();
    setInterval(() => this.checkAlive(), 15_000).unref();
  }

  private checkAlive() {
    for (const client of this.clients) {
      if (!client.alive) client.ws.terminate();
      client.alive = false;
      client.ws.ping();
    }
  }

  private attach(pc: StoredPc, agent: Agent) {
    const open = new Map<number, OpenScreen>();
    this.screens.set(pc.id, open);
    agent.on("message", (m) => {
      const viewers = () => this.viewers(pc.id, m.screen);
      const screen = open.get(m.screen);
      if (m.op === "size" && screen) {
        Object.assign(screen, { width: m.width, height: m.height, second: m.second ?? null });
        for (const client of viewers()) {
          const size = client.at!.second ? screen.second : screen;
          if (size) this.tell(client, { t: "size", width: size.width, height: size.height });
          else this.lose(client, "The second screen was closed.");
        }
        this.changed();
      } else if (m.op === "shape") {
        for (const client of viewers()) this.tell(client, { t: "shape", x: m.x, y: m.y, png: m.png });
      } else if (m.op === "clip") {
        for (const client of viewers()) this.tell(client, { t: "clip", text: m.text });
      }
    });
    agent.on("media", (kind, screen, body) => this.media(pc.id, kind, screen, body));
    void agent.call<ScreenInfo[]>({ op: "screens" }).then((list) => {
      for (const info of list) if (!open.has(info.screen)) open.set(info.screen, this.opened(info));
      this.changed();
    }).catch(() => {});
  }

  private opened(info: ScreenInfo): OpenScreen {
    return { ...info, second: info.second ?? null, watchOnly: false, streams: ["", ""], keyAsked: [0, 0], keyLater: [], thumb: "" };
  }

  private viewers(pc: string, screen: number) {
    return [...this.clients].filter((c) => c.at?.pc === pc && c.at.screen === screen);
  }

  private tell(client: Client, message: ToClient) {
    if (client.ws.readyState === 1) client.ws.send(JSON.stringify(message));
  }

  private media(pc: string, kind: number, source: number, body: Buffer) {
    const screen = source % SECOND, second = source >= SECOND;
    const packet = Buffer.allocUnsafe(body.length + 1);
    packet[0] = kind;
    body.copy(packet, 1);
    const key = body[0] === 1;
    for (const client of this.clients) {
      if (client.at?.pc !== pc || client.at.screen !== screen || client.ws.readyState !== 1) continue;
      const waiting = client.ws.bufferedAmount;
      if (kind === PACKET.audio) {
        if (client.sound && waiting < CALM) client.ws.send(packet);
      } else if (client.at.second !== second) continue;
      else if (kind === PACKET.jpeg) {
        if (client.codec === "jpeg" && waiting < CALM) client.ws.send(packet);
      } else if (client.codec === "h264") {
        if (waiting > BUSY) client.needsKey = true;
        if (client.needsKey && !key) {
          if (waiting < CALM) this.askKey(pc, screen, second);
          continue;
        }
        if (waiting > BUSY) continue;
        client.needsKey = false;
        client.ws.send(packet);
      }
    }
  }

  private askKey(pc: string, number: number, second: boolean) {
    const screen = this.screens.get(pc)?.get(number), part = Number(second);
    if (!screen) return;
    const early = screen.keyAsked[part]! + 400 - Date.now();
    if (early > 0) {
      screen.keyLater[part] ??= setTimeout(() => {
        screen.keyLater[part] = undefined;
        if (this.screens.get(pc)?.get(number) === screen) this.askKey(pc, number, second);
      }, early);
      return;
    }
    screen.keyAsked[part] = Date.now();
    this.pcs.state(pc).agent?.send({ op: "keyframe", screen: number, second });
  }

  private updateStreams(pc: string, number: number) {
    const screen = this.screens.get(pc)?.get(number);
    const agent = this.pcs.live.get(pc)?.agent;
    if (!screen || !agent) return;
    const viewers = this.viewers(pc, number);
    for (const second of [false, true]) {
      const codecs = [...new Set(viewers.filter((c) => c.at!.second === second).map((c) => c.codec))].sort();
      const sound = !second && viewers.some((c) => c.sound);
      const wanted = JSON.stringify([codecs, sound]);
      if (wanted === screen.streams[Number(second)] || (second && !codecs.length && !screen.streams[1])) continue;
      screen.streams[Number(second)] = wanted;
      agent.send({ op: "stream", screen: number, second, codecs, sound });
    }
  }

  connect(ws: WebSocket, person: StoredPerson) {
    const client: Client = { ws, person, at: null, codec: "jpeg", sound: false, thumbs: false, needsKey: true, phone: false, alive: true };
    ws.on("pong", () => (client.alive = true));
    this.clients.add(client);
    let work = Promise.resolve();
    ws.on("message", (data, binary) => {
      if (binary) return;
      let message: ToServer;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return ws.close();
      }
      if (message.t === "enter" || message.t === "view") {
        work = work.then(() => this.move(client, message)).catch((e: Error) => {
          this.tell(client, { t: "problem", text: e.message });
          if (!client.at) this.tell(client, { t: "lost", reason: e.message });
        });
      } else this.handle(client, message);
    });
    ws.on("error", () => ws.terminate());
    ws.on("close", () => {
      this.clients.delete(client);
      this.leave(client);
      this.changed();
    });
    this.changed();
  }

  private async move(client: Client, message: Extract<ToServer, { t: "enter" | "view" }>) {
    const pc = this.pcs.get(String(message.pc));
    if (!this.store.canUse(client.person, pc)) throw new Error("You are not invited to this PC.");
    this.checkRoom(client.person, pc);
    const second = message.second === true;
    let number = 0;
    if (message.t === "enter") {
      client.phone = message.phone === true;
      const size = { width: clamp(message.width, 320, 3840), height: clamp(message.height, 320, 2160) };
      const { agent, screen } = await this.open(pc.id, client.person.id, client.person.name, size, client.phone);
      number = screen;
      if (second) await agent.call({ op: "second", screen: number, on: true, ...size });
      else agent.send({ op: "resize", screen: number, ...size });
    } else {
      number = clamp(message.screen, 0, 255);
    }
    const screen = this.screens.get(pc.id)?.get(number);
    const size = second ? screen?.second : screen;
    if (!screen || !size) throw new Error("This screen was closed.");
    if (client.ws.readyState !== 1) return this.checkSecond(pc.id, number);
    if (client.at?.pc !== pc.id || client.at.screen !== number || client.at.second !== second) this.leave(client);
    client.at = { pc: pc.id, screen: number, second };
    client.needsKey = true;
    this.tell(client, { t: "at", pc: pc.id, screen: number, second, width: size.width, height: size.height });
    this.updateStreams(pc.id, number);
    this.pcs.state(pc.id).agent?.send({ op: "shape", screen: number });
    this.movedAt.add(`${pc.id}/${number}`);
    screen.keyAsked[Number(second)] = 0;
    this.askKey(pc.id, number, second);
    this.changed();
  }

  private checkRoom(person: StoredPerson, pc: StoredPc) {
    if (["off", "error"].includes(this.pcs.state(pc.id).status) && !this.store.mayStart(person, pc)) throw new Error(`${pc.name} is off. Ask the host to turn it on or to allow you to turn it on.`);
    const inside = this.inside(pc.id), { people } = this.store.settings;
    if (!person.host && !inside.has(person.id) && inside.size >= people) throw new Error(`${pc.name} is full. The host allows ${people} ${people === 1 ? "person" : "people"} at the same time.`);
  }

  private inside(pc: string) {
    return new Set([...this.clients].filter((c) => c.at?.pc === pc).map((c) => c.person.id));
  }

  mayStop(person: StoredPerson, pc: StoredPc) {
    return this.store.owns(person, pc) || (this.store.mayStart(person, pc) && [...this.inside(pc.id)].every((id) => id === person.id));
  }

  private checkSecond(pc: string, number: number) {
    setTimeout(() => {
      const screen = this.screens.get(pc)?.get(number);
      if (!screen?.second || this.viewers(pc, number).some((c) => c.at!.second && c.person.id === screen.person)) return;
      this.pcs.live.get(pc)?.agent?.send({ op: "second", screen: number, on: false });
    }, SECOND_STAYS).unref();
  }

  async open(pc: string, person: string, name: string, size: { width: number; height: number }, phone = false) {
    const agent = await this.pcs.on(pc);
    const info = await agent.call<ScreenInfo>({ op: "screen", person, name, phone, ...size }, 40_000);
    const open = this.screens.get(pc);
    if (!open) throw new Error("This PC was turned off.");
    if (!open.has(info.screen)) open.set(info.screen, this.opened(info));
    this.changed();
    return { agent, screen: info.screen };
  }

  point(pc: string, screen: number, person: string, x: number, y: number, down: boolean) {
    this.pointers.set(person, { person, x, y, down, second: false });
    this.movedAt.add(`${pc}/${screen}`);
  }

  private handle(client: Client, m: Exclude<ToServer, { t: "enter" | "view" }>) {
    if (m.t === "codec") client.codec = m.codec === "h264" ? "h264" : "jpeg";
    if (m.t === "sound") client.sound = m.on === true;
    if (m.t === "thumbs") {
      client.thumbs = m.on === true;
      if (client.thumbs) this.sendKnownThumbs(client);
      return;
    }
    if (m.t === "away") {
      this.leave(client);
      return this.changed();
    }
    if (!client.at) return;
    const { pc, screen: number, second } = client.at;
    const screen = this.screens.get(pc)?.get(number);
    const agent = this.pcs.live.get(pc)?.agent;
    if (!screen || !agent) return;
    const own = screen.person === client.person.id;
    if (m.t === "codec" || m.t === "sound") {
      client.needsKey = true;
      this.updateStreams(pc, number);
      return this.askKey(pc, number, second);
    }
    if (m.t === "keyframe") {
      client.needsKey = true;
      return this.askKey(pc, number, second);
    }
    if (m.t === "watchOnly") {
      if (own) screen.watchOnly = m.on === true;
      return this.changed();
    }
    if (m.t === "size") {
      if (own) agent.send({ op: "resize", screen: number, second, width: clamp(m.width, 320, 3840), height: clamp(m.height, 320, 2160) });
      return;
    }
    const allowed = own || !screen.watchOnly;
    if (m.t === "pointer") {
      const there = m.second ?? second, size = there ? screen.second : screen;
      if (!size) return;
      const x = clamp(m.x, 0, size.width - 1), y = clamp(m.y, 0, size.height - 1), buttons = clamp(m.buttons, 0, 127);
      this.pointers.set(client.person.id, { person: client.person.id, x, y, down: (buttons & 7) > 0, second: there });
      this.movedAt.add(`${pc}/${number}`);
      if (allowed) agent.send({ op: "pointer", screen: number, who: client.person.id, x: there ? x + screen.width : x, y, buttons });
    } else if (allowed && m.t === "key") {
      agent.send({ op: "key", screen: number, who: client.person.id, sym: clamp(m.sym, 0, 0xffffffff), down: m.down === true });
    } else if (allowed && m.t === "paste" && typeof m.text === "string" && m.text.length < 500_000) {
      void agent.call({ op: "paste", screen: number, text: m.text }).catch(() => {});
    }
  }

  private leave(client: Client) {
    const at = client.at;
    if (!at) return;
    client.at = null;
    const still = [...this.clients].some((c) => c.person.id === client.person.id && c.at?.pc === at.pc && c.at.screen === at.screen);
    if (!still) {
      this.pointers.delete(client.person.id);
      this.movedAt.add(`${at.pc}/${at.screen}`);
      this.pcs.live.get(at.pc)?.agent?.send({ op: "leave", screen: at.screen, who: client.person.id });
    }
    this.updateStreams(at.pc, at.screen);
    if (at.second) this.checkSecond(at.pc, at.screen);
  }

  private lose(client: Client, reason: string) {
    client.at = null;
    this.tell(client, { t: "lost", reason });
  }

  async closeScreen(pc: string, number: number, person: StoredPerson) {
    const screen = this.screens.get(pc)?.get(number);
    if (!screen) return;
    if (screen.person !== person.id && screen.person !== helperOf(person.id) && !person.host) throw new Error("Only its owner can close this screen.");
    await this.endScreen(pc, number);
  }

  private async endScreen(pc: string, number: number) {
    this.screens.get(pc)!.delete(number);
    for (const client of this.viewers(pc, number)) this.lose(client, "This screen was closed.");
    this.changed();
    await this.pcs.state(pc).agent?.call({ op: "close", screen: number });
  }

  kick(person: string) {
    for (const client of this.clients) if (client.person.id === person) client.ws.close(4001, "removed");
    for (const [pc, open] of this.screens) {
      for (const [number, screen] of open) if (screen.person === person || screen.person === helperOf(person)) void this.endScreen(pc, number).catch(() => {});
    }
  }

  private sendPointers() {
    if (!this.movedAt.size) return;
    const moved = [...this.movedAt];
    this.movedAt.clear();
    for (const place of moved) {
      const [pc, number] = place.split("/") as [string, string];
      const viewers = this.viewers(pc, Number(number));
      const people = new Set([...viewers.map((c) => c.person.id), this.screens.get(pc)?.get(Number(number))?.person ?? ""]);
      for (const client of viewers) {
        const list = [...people].filter((id) => id !== client.person.id).map((id) => this.pointers.get(id)).filter((p) => !!p && p.second === client.at!.second).map((p) => p!);
        this.tell(client, { t: "cursors", list: list.map(({ person, x, y, down }) => ({ person, x, y, down })) });
      }
    }
  }

  private audience(pc: string) {
    const stored = this.pcs.get(pc);
    return [...this.clients].filter((c) => c.thumbs && this.store.canUse(c.person, stored));
  }

  private async sendThumbs() {
    for (const [pc, open] of this.screens) {
      const agent = this.pcs.live.get(pc)?.agent;
      const audience = this.audience(pc);
      if (!agent || !audience.length) continue;
      const width = audience.some((c) => !c.at) ? 720 : 320;
      for (const screen of open.values()) {
        const jpg = await agent.call<string>({ op: "thumb", screen: screen.screen, width }, 5000).catch(() => "");
        if (!jpg || jpg === screen.thumb || !this.screens.has(pc)) continue;
        screen.thumb = jpg;
        for (const client of this.audience(pc)) this.tell(client, { t: "thumb", pc, screen: screen.screen, jpg });
      }
    }
  }

  private sendKnownThumbs(client: Client) {
    for (const [pc, open] of this.screens) {
      if (!this.store.canUse(client.person, this.pcs.get(pc))) continue;
      for (const screen of open.values()) if (screen.thumb) this.tell(client, { t: "thumb", pc, screen: screen.screen, jpg: screen.thumb });
    }
  }

  changed() {
    this.stateTimer ??= setTimeout(() => {
      this.stateTimer = null;
      for (const client of this.clients) this.tell(client, this.stateFor(client.person));
    }, 40);
  }

  stateFor(person: StoredPerson): ToClient {
    const visible = Object.values(this.store.state.pcs).filter((pc) => this.store.canUse(person, pc));
    const roots = new Set(visible.map((pc) => pc.root));
    const online = new Map([...this.clients].map((c) => [c.person.id, null as Person["at"]]));
    for (const c of this.clients) if (c.at) online.set(c.person.id, { pc: c.at.pc, screen: c.at.screen });
    const people = Object.values(this.store.state.people)
      .filter((p) => person.host || p.host || p.roots.some((root) => roots.has(root)))
      .map((p): Person => {
        const at = online.get(p.id) ?? null;
        const shown = at && visible.some((pc) => pc.id === at.pc) ? at : null;
        return { id: p.id, name: p.name, color: p.color, host: p.host, mayStart: p.host || p.mayStart === true, online: online.has(p.id), at: shown };
      });
    for (const p of people.filter((p) => pcsUse(this.screens, helperOf(p.id)))) people.push({ ...p, id: helperOf(p.id), name: `AI for ${p.name}`, host: false, online: false, at: null });
    const pcs = visible.map((pc): Pc => {
      const live = this.pcs.state(pc.id);
      const screens = [...(this.screens.get(pc.id)?.values() ?? [])].map(({ screen, person: owner, width, height, phone, watchOnly, second }) => ({ screen, person: owner, width, height, phone, watchOnly, second }));
      return { id: pc.id, name: pc.name, root: pc.root, parent: pc.parent, status: live.status, note: live.note, createdBy: pc.createdBy, createdAt: pc.createdAt, screens, mayStart: this.store.mayStart(person, pc), mayStop: this.mayStop(person, pc), given: pc.given === true };
    });
    const invites = Object.fromEntries(visible.filter((pc) => !pc.parent).map((pc) => [pc.id, pc.invite]));
    return { t: "state", me: person.id, people, pcs, invites, sharing: person.host ? this.sharing() : null, settings: person.host ? this.settings() : null, helper: this.helper(person.id) };
  }
}
