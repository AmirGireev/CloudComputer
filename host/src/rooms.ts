// Connects browsers to screens and passes on video, input and mouse pointers.
import type { WebSocket } from "ws";
import { PACKET, type Codec, type Pc, type Person, type Helper, type HostSettings, type Part, type ScreenInfo, type Sharing, type ToClient, type ToServer, type Twin } from "../../shared/protocol.ts";
import type { Agent } from "./agent.ts";
import { helperOf, type Desk } from "./helper.ts";
import type { Pcs } from "./pcs.ts";
import type { Store, StoredPc, StoredPerson } from "./store.ts";

const BUSY = 1_500_000, CALM = 200_000;
const PART = 16;

interface Client {
  ws: WebSocket;
  person: StoredPerson;
  at: { pc: string; screen: number; part: number } | null;
  side: boolean;
  codec: Codec;
  sound: boolean;
  thumbs: boolean;
  needsKey: boolean;
  phone: boolean;
  alive: boolean;
}

interface OpenPart extends Part {
  stream: string;
  keyAsked: number;
  keyLater?: NodeJS.Timeout;
  thumb: string;
}

interface OpenScreen extends ScreenInfo {
  parts: OpenPart[];
  sound: boolean;
}

const fresh = (part: Part): OpenPart => ({ ...part, stream: "[]", keyAsked: 0, thumb: "" });
const partOf = (screen: OpenScreen | undefined, part: number) => screen?.parts.find((known) => known.part === part);

const pcsUse = (screens: Map<string, Map<number, OpenScreen>>, person: string) => [...screens.values()].some((open) => [...open.values()].some((screen) => screen.person === person));
const clamp = (value: unknown, low: number, high: number) => Math.max(low, Math.min(high, Math.round(Number(value) || 0)));

export class Rooms implements Desk {
  helper: (person: string) => Helper | null = () => null;
  sharing: () => Sharing = () => ({ home: false, internet: "off", problem: "" });
  settings: () => HostSettings | null = () => null;
  twin: (pc: StoredPc) => Twin | null = () => null;
  private clients = new Set<Client>();
  private screens = new Map<string, Map<number, OpenScreen>>();
  private pointers = new Map<string, { person: string; x: number; y: number; down: boolean; place: string; part: number }>();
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
        screen.parts = (m.parts as Part[]).map((part) => Object.assign(partOf(screen, part.part) ?? fresh(part), part));
        for (const client of viewers()) {
          const part = partOf(screen, client.at!.part);
          if (part) this.tell(client, { t: "size", width: part.width, height: part.height });
          else if (client.person.id === screen.person && !client.side) this.show(client, pc.id, screen, screen.parts[0]!);
          else this.lose(client, "This screen was closed.");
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
    return { ...info, parts: info.parts.map(fresh), sound: false };
  }

  private viewers(pc: string, screen: number) {
    return [...this.clients].filter((c) => c.at?.pc === pc && c.at.screen === screen);
  }

  private tell(client: Client, message: ToClient) {
    if (client.ws.readyState === 1) client.ws.send(JSON.stringify(message));
  }

  private media(pc: string, kind: number, source: number, body: Buffer) {
    const screen = source % PART, part = Math.floor(source / PART);
    const packet = Buffer.allocUnsafe(body.length + 1);
    packet[0] = kind;
    body.copy(packet, 1);
    const key = body[0] === 1;
    for (const client of this.clients) {
      if (client.at?.pc !== pc || client.at.screen !== screen || client.ws.readyState !== 1) continue;
      const waiting = client.ws.bufferedAmount;
      if (kind === PACKET.audio) {
        if (client.sound && waiting < CALM) client.ws.send(packet);
      } else if (client.at.part !== part) continue;
      else if (kind === PACKET.jpeg) {
        if (client.codec === "jpeg" && waiting < CALM) client.ws.send(packet);
      } else if (client.codec === "h264") {
        if (waiting > BUSY) client.needsKey = true;
        if (client.needsKey && !key) {
          if (waiting < CALM) this.askKey(pc, screen, part);
          continue;
        }
        if (waiting > BUSY) continue;
        client.needsKey = false;
        client.ws.send(packet);
      }
    }
  }

  private askKey(pc: string, number: number, which: number) {
    const part = partOf(this.screens.get(pc)?.get(number), which);
    if (!part) return;
    const early = part.keyAsked + 400 - Date.now();
    if (early > 0) {
      part.keyLater ??= setTimeout(() => {
        part.keyLater = undefined;
        if (partOf(this.screens.get(pc)?.get(number), which) === part) this.askKey(pc, number, which);
      }, early);
      return;
    }
    part.keyAsked = Date.now();
    this.pcs.state(pc).agent?.send({ op: "keyframe", screen: number, part: which });
  }

  private updateStreams(pc: string, number: number) {
    const screen = this.screens.get(pc)?.get(number);
    const agent = this.pcs.live.get(pc)?.agent;
    if (!screen || !agent) return;
    const viewers = this.viewers(pc, number);
    for (const part of screen.parts) {
      const codecs = [...new Set(viewers.filter((c) => c.at!.part === part.part).map((c) => c.codec))].sort();
      const wanted = JSON.stringify(codecs);
      if (wanted === part.stream) continue;
      part.stream = wanted;
      agent.send({ op: "stream", screen: number, part: part.part, codecs });
    }
    const sound = viewers.some((c) => c.sound);
    if (sound === screen.sound) return;
    screen.sound = sound;
    agent.send({ op: "sound", screen: number, on: sound });
  }

  connect(ws: WebSocket, person: StoredPerson) {
    const client: Client = { ws, person, at: null, side: false, codec: "jpeg", sound: false, thumbs: false, needsKey: true, phone: false, alive: true };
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
    let number = 0, which = message.part;
    if (message.t === "enter") {
      client.phone = message.phone === true;
      const size = { width: clamp(message.width, 320, 3840), height: clamp(message.height, 320, 2160) };
      const { agent, screen } = await this.open(pc.id, client.person.id, client.person.name, size, client.phone);
      number = screen;
      const open = this.screens.get(pc.id)!.get(number)!, { screens } = this.store.rules(pc);
      if (which === "new") {
        if (open.parts.length >= screens) throw new Error(`Everyone can have ${screens} ${screens === 1 ? "screen" : "screens"} on this PC. Close one first.`);
        which = await agent.call<number>({ op: "add", screen: number, ...size });
      } else {
        which = (partOf(open, Number(which)) ?? open.parts[0]!).part;
        agent.send({ op: "resize", screen: number, part: which, ...size });
      }
    } else {
      client.side = message.side === true;
      number = clamp(message.screen, 0, 255);
    }
    const screen = this.screens.get(pc.id)?.get(number), part = which === undefined ? screen?.parts[0] : partOf(screen, Number(which));
    if (!screen || !part) throw new Error("This screen was closed.");
    if (client.ws.readyState === 1) this.show(client, pc.id, screen, part);
    this.changed();
  }

  private show(client: Client, pc: string, screen: OpenScreen, part: OpenPart) {
    const number = screen.screen;
    if (client.at?.pc !== pc || client.at.screen !== number) this.leave(client);
    client.at = { pc, screen: number, part: part.part };
    client.needsKey = true;
    this.tell(client, { t: "at", pc, screen: number, part: part.part, width: part.width, height: part.height });
    this.updateStreams(pc, number);
    this.pcs.state(pc).agent?.send({ op: "shape", screen: number });
    this.movedAt.add(`${pc}/${number}`);
    part.keyAsked = 0;
    this.askKey(pc, number, part.part);
  }

  private checkRoom(person: StoredPerson, pc: StoredPc) {
    if (["off", "error"].includes(this.pcs.state(pc.id).status) && !this.store.mayStart(person, pc)) throw new Error(`${pc.name} is off. Ask the host to turn it on or to allow you to turn it on.`);
    const inside = this.inside(pc.id), { people } = this.store.rules(pc);
    if (!person.host && !inside.has(person.id) && inside.size >= people) throw new Error(`${pc.name} is full. The host allows ${people} ${people === 1 ? "person" : "people"} at the same time.`);
  }

  private inside(pc: string) {
    return new Set([...this.clients].filter((c) => c.at?.pc === pc).map((c) => c.person.id));
  }

  mayStop(person: StoredPerson, pc: StoredPc) {
    return this.store.owns(person, pc) || (this.store.mayStart(person, pc) && [...this.inside(pc.id)].every((id) => id === person.id));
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
    this.pointers.set(person, { person, x, y, down, place: `${pc}/${screen}`, part: 0 });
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
    const { pc, screen: number, part } = client.at;
    const screen = this.screens.get(pc)?.get(number);
    const agent = this.pcs.live.get(pc)?.agent;
    if (!screen || !agent) return;
    const own = screen.person === client.person.id;
    if (m.t === "codec" || m.t === "sound") {
      client.needsKey = true;
      this.updateStreams(pc, number);
      return this.askKey(pc, number, part);
    }
    if (m.t === "keyframe") {
      client.needsKey = true;
      return this.askKey(pc, number, part);
    }
    if (m.t === "watchOnly") {
      const chosen = partOf(screen, m.part ?? part);
      if (own && chosen) chosen.watchOnly = m.on === true;
      return this.changed();
    }
    if (m.t === "size") {
      if (own && !client.side) agent.send({ op: "resize", screen: number, part, width: clamp(m.width, 320, 3840), height: clamp(m.height, 320, 2160) });
      return;
    }
    const locked = own ? [] : screen.parts.filter((known) => known.watchOnly).map((known) => known.part);
    const allowed = !locked.includes(part);
    if (m.t === "pointer") {
      const there = m.part ?? part, size = partOf(screen, there);
      if (!size) return;
      const x = clamp(m.x, 0, size.width - 1), y = clamp(m.y, 0, size.height - 1), buttons = clamp(m.buttons, 0, 127);
      this.pointers.set(client.person.id, { person: client.person.id, x, y, down: (buttons & 7) > 0, place: `${pc}/${number}`, part: there });
      this.movedAt.add(`${pc}/${number}`);
      if (!locked.includes(there)) agent.send({ op: "pointer", screen: number, who: client.person.id, part: there, x, y, buttons });
    } else if (allowed && m.t === "key") {
      agent.send({ op: "key", screen: number, who: client.person.id, sym: clamp(m.sym, 0, 0xffffffff), down: m.down === true, locked });
    } else if (allowed && m.t === "menu") {
      void agent.call({ op: "menu", screen: number, part }).catch(() => {});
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
  }

  private lose(client: Client, reason: string) {
    client.at = null;
    this.tell(client, { t: "lost", reason });
  }

  async closeScreen(pc: string, number: number, person: StoredPerson, part?: number) {
    const screen = this.screens.get(pc)?.get(number);
    if (!screen) return;
    if (screen.person !== person.id && screen.person !== helperOf(person.id) && !person.host) throw new Error("Only its owner can close this screen.");
    if (part === undefined || (screen.parts.length === 1 && partOf(screen, part))) await this.endScreen(pc, number);
    else await this.pcs.state(pc).agent?.call({ op: "remove", screen: number, part });
  }

  private async endScreen(pc: string, number: number) {
    this.screens.get(pc)!.delete(number);
    for (const client of this.viewers(pc, number)) this.lose(client, "This screen was closed.");
    this.changed();
    await this.pcs.state(pc).agent?.call({ op: "close", screen: number });
  }

  kick(person: string, root?: string) {
    for (const client of this.clients) if (client.person.id === person) root ? client.ws.close(1012, "changed") : client.ws.close(4001, "removed");
    for (const [pc, open] of this.screens) {
      if (root && this.store.state.pcs[pc]?.root !== root) continue;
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
        const list = [...people].filter((id) => id !== client.person.id).map((id) => this.pointers.get(id)).filter((p) => !!p && p.place === place && p.part === client.at!.part).map((p) => p!);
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
        for (const part of screen.parts) {
          const jpg = await agent.call<string>({ op: "thumb", screen: screen.screen, part: part.part, width }, 5000).catch(() => "");
          if (!jpg || jpg === part.thumb || !this.screens.has(pc)) continue;
          part.thumb = jpg;
          for (const client of this.audience(pc)) this.tell(client, { t: "thumb", pc, screen: screen.screen, part: part.part, jpg });
        }
      }
    }
  }

  private sendKnownThumbs(client: Client) {
    for (const [pc, open] of this.screens) {
      if (!this.store.canUse(client.person, this.pcs.get(pc))) continue;
      for (const screen of open.values()) {
        for (const part of screen.parts) if (part.thumb) this.tell(client, { t: "thumb", pc, screen: screen.screen, part: part.part, jpg: part.thumb });
      }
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
    for (const c of this.clients) if (c.at && !c.side && !online.get(c.person.id)) online.set(c.person.id, { ...c.at });
    const people = Object.values(this.store.state.people)
      .filter((p) => person.host || p.host || p.roots.some((root) => roots.has(root)))
      .map((p): Person => {
        const at = online.get(p.id) ?? null;
        const shown = at && visible.some((pc) => pc.id === at.pc) ? at : null;
        return { id: p.id, name: p.name, color: p.color, host: p.host, starts: person.host ? p.starts ?? [] : [], uses: person.host ? p.roots : [], online: online.has(p.id), at: shown };
      });
    for (const p of people.filter((p) => pcsUse(this.screens, helperOf(p.id)))) people.push({ ...p, id: helperOf(p.id), name: `AI for ${p.name}`, host: false, online: false, at: null });
    const pcs = visible.map((pc): Pc => {
      const live = this.pcs.state(pc.id);
      const screens = [...(this.screens.get(pc.id)?.values() ?? [])].map(({ screen, person: owner, parts, phone }): ScreenInfo => (
        { screen, person: owner, phone, parts: parts.map(({ part, width, height, watchOnly }) => ({ part, width, height, watchOnly: watchOnly === true })) }));
      const may = {
        start: this.store.mayStart(person, pc), stop: this.mayStop(person, pc), copy: this.store.may(person, pc, "copy"),
        programs: this.store.may(person, pc, "programs"), invite: this.store.may(person, pc, "invite"),
      };
      return { id: pc.id, name: pc.name, root: pc.root, parent: pc.parent, status: live.status, note: live.note, createdBy: pc.createdBy, createdAt: pc.createdAt, screens, rules: this.store.rules(pc), may, given: pc.given === true, twin: person.host ? this.twin(pc) : null };
    });
    const invites = Object.fromEntries(visible.filter((pc) => !pc.parent && this.store.may(person, pc, "invite")).map((pc) => [pc.id, pc.invite]));
    return { t: "state", me: person.id, people, pcs, invites, sharing: person.host ? this.sharing() : null, settings: person.host ? this.settings() : null, helper: this.helper(person.id) };
  }
}
