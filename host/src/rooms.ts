// Connects browsers to screens and passes on video, input and mouse pointers.
import type { WebSocket } from "ws";
import { PACKET, type Codec, type Pc, type Person, type ScreenInfo, type Sharing, type ToClient, type ToServer } from "../../shared/protocol.ts";
import type { Agent } from "./agent.ts";
import type { Pcs } from "./pcs.ts";
import type { Store, StoredPc, StoredPerson } from "./store.ts";

const BUSY = 1_500_000, CALM = 200_000;

interface Client {
  ws: WebSocket;
  person: StoredPerson;
  at: { pc: string; screen: number } | null;
  codec: Codec;
  sound: boolean;
  thumbs: boolean;
  needsKey: boolean;
  phone: boolean;
  alive: boolean;
}

interface OpenScreen extends ScreenInfo {
  streams: string;
  keyAsked: number;
  thumb: string;
}

const clamp = (value: unknown, low: number, high: number) => Math.max(low, Math.min(high, Math.round(Number(value) || 0)));

export class Rooms {
  sharing: () => Sharing = () => ({ home: false, internet: "off", problem: "" });
  private clients = new Set<Client>();
  private screens = new Map<string, Map<number, OpenScreen>>();
  private pointers = new Map<string, { person: string; x: number; y: number; down: boolean }>();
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
        Object.assign(screen, { width: m.width, height: m.height });
        for (const client of viewers()) this.tell(client, { t: "size", width: m.width, height: m.height });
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
    return { ...info, watchOnly: false, streams: "", keyAsked: 0, thumb: "" };
  }

  private viewers(pc: string, screen: number) {
    return [...this.clients].filter((c) => c.at?.pc === pc && c.at.screen === screen);
  }

  private tell(client: Client, message: ToClient) {
    if (client.ws.readyState === 1) client.ws.send(JSON.stringify(message));
  }

  private media(pc: string, kind: number, screen: number, body: Buffer) {
    const packet = Buffer.allocUnsafe(body.length + 1);
    packet[0] = kind;
    body.copy(packet, 1);
    const key = body[0] === 1;
    for (const client of this.clients) {
      if (client.at?.pc !== pc || client.at.screen !== screen || client.ws.readyState !== 1) continue;
      const waiting = client.ws.bufferedAmount;
      if (kind === PACKET.audio) {
        if (client.sound && waiting < CALM) client.ws.send(packet);
      } else if (kind === PACKET.jpeg) {
        if (client.codec === "jpeg" && waiting < CALM) client.ws.send(packet);
      } else if (client.codec === "h264") {
        if (waiting > BUSY) client.needsKey = true;
        if (client.needsKey && !key) {
          if (waiting < CALM) this.askKey(pc, screen);
          continue;
        }
        if (waiting > BUSY) continue;
        client.needsKey = false;
        client.ws.send(packet);
      }
    }
  }

  private askKey(pc: string, number: number) {
    const screen = this.screens.get(pc)?.get(number);
    if (!screen || Date.now() - screen.keyAsked < 400) return;
    screen.keyAsked = Date.now();
    this.pcs.state(pc).agent?.send({ op: "keyframe", screen: number });
  }

  private updateStreams(pc: string, number: number) {
    const screen = this.screens.get(pc)?.get(number);
    const agent = this.pcs.live.get(pc)?.agent;
    if (!screen || !agent) return;
    const viewers = this.viewers(pc, number);
    const codecs = [...new Set(viewers.map((c) => c.codec))].sort();
    const sound = viewers.some((c) => c.sound);
    const wanted = JSON.stringify([codecs, sound]);
    if (wanted === screen.streams) return;
    screen.streams = wanted;
    agent.send({ op: "stream", screen: number, codecs, sound });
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
    let number = 0;
    if (message.t === "enter") {
      const agent = await this.pcs.on(pc.id);
      client.phone = message.phone === true;
      const size = { width: clamp(message.width, 320, 3840), height: clamp(message.height, 320, 2160) };
      const info = await agent.call<ScreenInfo>(
        { op: "screen", person: client.person.id, name: client.person.name, phone: client.phone, ...size }, 40_000,
      );
      number = info.screen;
      const open = this.screens.get(pc.id);
      if (!open) throw new Error("This PC was turned off.");
      if (!open.has(number)) open.set(number, this.opened(info));
      agent.send({ op: "resize", screen: number, ...size });
    } else {
      number = clamp(message.screen, 0, 255);
    }
    const screen = this.screens.get(pc.id)?.get(number);
    if (!screen) throw new Error("This screen was closed.");
    if (client.ws.readyState !== 1) return;
    if (client.at?.pc !== pc.id || client.at.screen !== number) this.leave(client);
    client.at = { pc: pc.id, screen: number };
    client.needsKey = true;
    this.tell(client, { t: "at", pc: pc.id, screen: number, width: screen.width, height: screen.height });
    this.updateStreams(pc.id, number);
    this.pcs.state(pc.id).agent?.send({ op: "shape", screen: number });
    screen.keyAsked = 0;
    this.askKey(pc.id, number);
    this.changed();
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
    const { pc, screen: number } = client.at;
    const screen = this.screens.get(pc)?.get(number);
    const agent = this.pcs.live.get(pc)?.agent;
    if (!screen || !agent) return;
    const own = screen.person === client.person.id;
    if (m.t === "codec" || m.t === "sound") {
      client.needsKey = true;
      this.updateStreams(pc, number);
      return this.askKey(pc, number);
    }
    if (m.t === "keyframe") {
      client.needsKey = true;
      return this.askKey(pc, number);
    }
    if (m.t === "watchOnly") {
      if (own) screen.watchOnly = m.on === true;
      return this.changed();
    }
    if (m.t === "size") {
      if (own) agent.send({ op: "resize", screen: number, width: clamp(m.width, 320, 3840), height: clamp(m.height, 320, 2160) });
      return;
    }
    const allowed = own || !screen.watchOnly;
    if (m.t === "pointer") {
      const x = clamp(m.x, 0, screen.width - 1), y = clamp(m.y, 0, screen.height - 1), buttons = clamp(m.buttons, 0, 127);
      this.pointers.set(client.person.id, { person: client.person.id, x, y, down: (buttons & 7) > 0 });
      this.movedAt.add(`${pc}/${number}`);
      if (allowed) agent.send({ op: "pointer", screen: number, who: client.person.id, x, y, buttons });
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
  }

  private lose(client: Client, reason: string) {
    client.at = null;
    this.tell(client, { t: "lost", reason });
  }

  async closeScreen(pc: string, number: number, person: StoredPerson) {
    const screen = this.screens.get(pc)?.get(number);
    if (!screen) return;
    if (screen.person !== person.id && !person.host) throw new Error("Only its owner can close this screen.");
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
      for (const [number, screen] of open) if (screen.person === person) void this.endScreen(pc, number).catch(() => {});
    }
  }

  private sendPointers() {
    if (!this.movedAt.size) return;
    const moved = [...this.movedAt];
    this.movedAt.clear();
    for (const place of moved) {
      const [pc, number] = place.split("/") as [string, string];
      const viewers = this.viewers(pc, Number(number));
      const people = new Set(viewers.map((c) => c.person.id));
      for (const client of viewers) {
        const list = [...people].filter((id) => id !== client.person.id).map((id) => this.pointers.get(id)).filter((p) => p !== undefined);
        this.tell(client, { t: "cursors", list });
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
      if (!agent || !this.audience(pc).length) continue;
      for (const screen of open.values()) {
        const jpg = await agent.call<string>({ op: "thumb", screen: screen.screen }, 5000).catch(() => "");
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
    for (const c of this.clients) if (c.at) online.set(c.person.id, c.at);
    const people = Object.values(this.store.state.people)
      .filter((p) => person.host || p.host || p.roots.some((root) => roots.has(root)))
      .map((p): Person => {
        const at = online.get(p.id) ?? null;
        const shown = at && visible.some((pc) => pc.id === at.pc) ? at : null;
        return { id: p.id, name: p.name, color: p.color, host: p.host, online: online.has(p.id), at: shown };
      });
    const pcs = visible.map((pc): Pc => {
      const live = this.pcs.state(pc.id);
      const screens = [...(this.screens.get(pc.id)?.values() ?? [])].map(({ screen, person: owner, width, height, phone, watchOnly }) => ({ screen, person: owner, width, height, phone, watchOnly }));
      return { id: pc.id, name: pc.name, root: pc.root, parent: pc.parent, status: live.status, note: live.note, createdBy: pc.createdBy, createdAt: pc.createdAt, screens };
    });
    const invites = Object.fromEntries(visible.filter((pc) => !pc.parent).map((pc) => [pc.id, pc.invite]));
    return { t: "state", me: person.id, people, pcs, invites, sharing: person.host ? this.sharing() : null };
  }
}
