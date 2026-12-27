// Answers web requests, checks who is asking and hands live connections to the rooms.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { createWebSocketStream, WebSocketServer } from "ws";
import type { MergeChoice, Rules, Settings } from "../../shared/protocol.ts";
import { config } from "./config.ts";
import { Helpers } from "./helper.ts";
import { Incoming } from "./incoming.ts";
import { cleanName, Pcs } from "./pcs.ts";
import { Rooms } from "./rooms.ts";
import { SetupState } from "./setup.ts";
import { Handover } from "./handover.ts";
import { Peers } from "./peers.ts";
import { Stale, Twins } from "./twins.ts";
import { ShareState } from "./sharing.ts";
import { MOST_COPIES, MOST_PEOPLE, MOST_SCREENS, same, Store, type StoredPc, type StoredPerson } from "./store.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".png": "image/png", ".webmanifest": "application/manifest+json",
};
const JSON_HEAD = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const BEAT = 20_000;
const COOKIE = "cloudpc";
const OWN_ACTIONS = ["", "rules", "link", "off", "people", "screens"];

class Refused extends Error {
  readonly status: number;
  constructor(status: number, text: string) {
    super(text);
    this.status = status;
  }
}

export function createHost(store = new Store(config.data), canAutostart = false) {
  const setup = new SetupState(store.state.image);
  const pcs = new Pcs(store, () => {
    if (setup.state.image !== "ready") throw new Error("Linux is not set up yet.");
    return setup.image;
  }, () => setup.cardOptions());
  pcs.needDocker = (waiting, background) => setup.need(waiting, background);
  const rooms = new Rooms(store, pcs);
  const share = new ShareState(wire, () => store.linkKey());
  const helpers = new Helpers(rooms, config.addresses);
  const handover = new Handover(pcs);
  const incoming = new Incoming(pcs);
  const peers = new Peers(() => store.identity(), config.bootstrap);
  const twins = new Twins(store, pcs, peers);
  pcs.onChange = () => {
    rooms.changed();
    twins.changed();
  };
  twins.onChange = () => rooms.changed();
  twins.personOf = personOf;
  twins.address = () => share.address;
  twins.signIn = (server, channel, person) => {
    guests.set(channel, person);
    server.emit("connection", channel);
  };
  rooms.twin = (pc) => twins.view(pc);
  rooms.settings = () => ({ ...store.settings, most: setup.most, card: setup.card, fresh: store.rules(), canAutostart });
  rooms.helper = (person) => helpers.view(person);
  helpers.onChange = () => rooms.changed();
  rooms.sharing = () => share.state;
  share.onChange = () => {
    if (!!store.state.homeOpen !== share.state.home) {
      store.state.homeOpen = share.state.home;
      store.save();
    }
    rooms.changed();
    twins.changed();
  };
  setup.onChange = () => {
    if (setup.state.docker === "ready" && setup.state.image === "ready" && store.state.image !== setup.image) {
      store.state.image = setup.image;
      store.save();
    }
    rooms.changed();
  };
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4_000_000, perMessageDeflate: false });

  const guests = new WeakMap<object, StoredPerson>();
  function personOf(request: IncomingMessage) {
    const guest = guests.get(request.socket), cookie = (request.headers.cookie ?? "").split(/; */).find((part) => part.startsWith(`${COOKIE}=`));
    return guest ? (store.state.people[guest.id] ?? null) : store.personFrom(cookie?.slice(COOKIE.length + 1));
  }

  function sameSite(request: IncomingMessage) {
    const origin = request.headers.origin;
    return !origin || (URL.canParse(origin) && new URL(origin).host === request.headers.host);
  }

  function signIn(response: ServerResponse, request: IncomingMessage, cookie: string) {
    const safe = request.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    response.setHeader("Set-Cookie", `${COOKIE}=${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${safe}`);
  }

  async function bodyOf(request: IncomingMessage, form = false): Promise<Record<string, any>> {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of request) {
      parts.push(part);
      size += part.length;
      if (size > 1_000_000) throw new Refused(413, "That is too much at once.");
    }
    const text = Buffer.concat(parts).toString();
    if (form) return Object.fromEntries(new URLSearchParams(text));
    try {
      const value = text ? JSON.parse(text) : {};
      if (value && typeof value === "object") return value;
    } catch {}
    throw new Refused(400, "That request could not be read.");
  }

  function reply(response: ServerResponse, status: number, value: unknown) {
    if (!response.headersSent) response.writeHead(status, JSON_HEAD);
    response.end(JSON.stringify(value ?? null));
  }

  function pageFile(path: string) {
    const file = normalize(join(config.web, decodeURIComponent(path)));
    if (file.startsWith(config.web + sep) && extname(file)) {
      try {
        if (statSync(file).isFile()) return file;
      } catch {}
      return null;
    }
    return join(config.web, "index.html");
  }

  function sendPage(path: string, response: ServerResponse) {
    const file = pageFile(path);
    if (!file) return void response.writeHead(404).end();
    const lasting = path.startsWith("/assets/");
    response.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": lasting ? "public, max-age=31536000, immutable" : "no-cache" });
    createReadStream(file).on("error", () => response.destroy()).pipe(response);
  }

  function requirePc(person: StoredPerson, id: string) {
    const pc = pcs.get(id);
    if (!store.canUse(person, pc)) throw new Refused(403, "You are not invited to this PC.");
    return pc;
  }

  function invitedTo(token: string) {
    const pc = Object.values(store.state.pcs).find((p) => p.invite && same(p.invite, token));
    if (!pc) throw new Refused(404, "This invitation no longer works. Ask for a new link.");
    return pc;
  }

  function guestFrom(id: string, root?: string) {
    const other = Object.hasOwn(store.state.people, id) ? store.state.people[id] : undefined;
    if (!other || other.host || (root && !other.roots.includes(root))) throw new Refused(404, "This person is not here.");
    return other;
  }

  function requireHost(person: StoredPerson) {
    if (!person.host) throw new Refused(403, "Only the host can do that.");
  }

  function requireStart(person: StoredPerson, pc: StoredPc) {
    if (["off", "error"].includes(pcs.state(pc.id).status) && !store.mayStart(person, pc)) throw new Refused(403, `${pc.name} is off. Ask the host to turn it on.`);
  }

  function forget(other: StoredPerson) {
    twins.removePerson(other);
    delete store.state.people[other.id];
    store.save();
    helpers.removeKey(other.id);
    rooms.kick(other.id);
    rooms.changed();
  }

  function requireMay(person: StoredPerson, pc: StoredPc, what: "copies" | "programs" | "invite", text: string) {
    if (!store.may(person, pc, what)) throw new Refused(403, `The host does not allow guests to ${text} here.`);
  }

  function numberFrom(value: unknown, low: number, high: number) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < low || number > high) throw new Refused(400, `Choose a number from ${low} to ${high}.`);
    return number;
  }

  function rulesFrom(body: Record<string, any>, before?: Partial<Rules>) {
    const most = setup.most.cpus ? setup.most : { memoryGb: 64, cpus: 64 };
    const limits = { people: [1, MOST_PEOPLE], screens: [0, MOST_SCREENS], copies: [0, MOST_COPIES], memoryGb: [2, most.memoryGb], cpus: [1, most.cpus] } as const;
    const next: Partial<Rules> = { ...before };
    for (const name of Object.keys(limits) as (keyof typeof limits)[]) if (body[name] !== undefined) next[name] = numberFrom(body[name], limits[name][0], limits[name][1]);
    for (const name of ["start", "programs", "invite", "card", "cardPicture"] as const) if (typeof body[name] === "boolean") next[name] = body[name];
    if (["low", "normal", "high"].includes(body.quality)) next.quality = body.quality;
    return next;
  }

  function changeRules(pc: StoredPc, body: Record<string, any>) {
    pc.rules = rulesFrom(body, pc.rules);
    if (Array.isArray(body.starts)) {
      for (const other of Object.values(store.state.people)) {
        if (other.host || !other.roots.includes(pc.id)) continue;
        other.starts = [...(other.starts ?? []).filter((root) => root !== pc.id), ...(body.starts.includes(other.id) ? [pc.id] : [])];
      }
    }
    store.save();
    rooms.changed();
  }

  function changeSettings(body: Record<string, any>) {
    const next: Partial<Settings> = { ...store.state.settings };
    if (body.running !== undefined) next.running = numberFrom(body.running, 1, 8);
    if (typeof body.autostart === "boolean" && canAutostart) next.autostart = body.autostart;
    store.state.settings = next;
    store.save();
    rooms.changed();
  }

  async function api(request: IncomingMessage, response: ServerResponse, url: URL) {
    const method = request.method ?? "GET";
    const [area, id = "", action = "", extra = "", last] = url.pathname.split("/").slice(2).map(decodeURIComponent);
    const done = (value: unknown = {}) => reply(response, 200, value);
    if (method !== "GET" && !sameSite(request)) throw new Refused(403, "This request came from another website.");

    if (area === "give") {
      handover.find(id);
      if (method === "GET") return sendDownload(response, "handover.cloudpc", () => handover.send(id, response));
      if (method === "POST") return done(handover.done(id));
    }
    if (area === "invite" && method === "GET") {
      const pc = invitedTo(id);
      return done({ name: pc.name, id: pc.id });
    }
    if (area === "join" && method === "POST") {
      const body = await bodyOf(request), pc = invitedTo(String(body.token)), known = personOf(request);
      if (known) {
        if (!known.host && !known.roots.includes(pc.id)) known.roots.push(pc.id);
        store.save();
      } else signIn(response, request, store.addPerson(cleanName(body.name, "Guest"), false, pc.id).cookie);
      return done({ pc: pc.id });
    }

    const person = personOf(request);
    if (!person) throw new Refused(401, "Open your invitation link to join.");
    if (area === "me") {
      if (method === "PATCH") {
        person.name = cleanName((await bodyOf(request)).name, person.name);
        store.save();
        rooms.changed();
      }
      return done({ id: person.id, name: person.name, host: person.host });
    }
    if (area === "helper") {
      if (method === "PUT") {
        if (request.socket.localPort === config.homePort) throw new Refused(403, "Your key would travel unprotected through the home network. Use the internet link, or do this on the host computer.");
        const body = await bodyOf(request);
        await helpers.setKey(person.id, body.provider, String(body.key ?? "").trim());
      } else if (method === "DELETE") helpers.removeKey(person.id);
      else if (method === "PATCH") {
        const body = await bodyOf(request);
        helpers.change(person.id, body.model, body.limit);
      } else throw new Refused(404, "Not found.");
      return done();
    }
    if (area === "setup") {
      requireHost(person);
      if (method === "POST" && id === "docker") setup.wake();
      else if (method === "POST") void setup.build();
      else void setup.check();
      return done(setup.state);
    }
    if (area === "share" && method === "POST") {
      requireHost(person);
      const body = await bodyOf(request);
      if (typeof body.home === "boolean") await share.setHome(body.home);
      if (typeof body.internet === "boolean") share.setInternet(body.internet);
      return done(share.state);
    }
    if (area === "settings" && method === "PATCH") {
      requireHost(person);
      changeSettings(await bodyOf(request));
      return done();
    }
    if (area === "people") {
      requireHost(person);
      const other = guestFrom(id);
      if (method !== "DELETE") throw new Refused(404, "Not found.");
      forget(other);
      return done();
    }
    if (area !== "pcs") throw new Refused(404, "Not found.");

    if (!id && method === "POST") {
      requireHost(person);
      const { name, rules, own } = await bodyOf(request);
      return done({ id: pcs.plan(cleanName(name, "My PC"), person.id, rulesFrom(rules ?? {}), own === true) });
    }
    if (id === "open" && method === "POST") {
      requireHost(person);
      return done(await pcs.open(request, person.id));
    }
    if (id === "take" && method === "POST") {
      requireHost(person);
      const link = String((await bodyOf(request)).link ?? "");
      return done(await (twins.isCode(link) ? twins.join(link, person.id) : handover.take(link, person.id)));
    }
    const pc = requirePc(person, id);
    const owner = store.owns(person, pc);
    if (pc.own && !OWN_ACTIONS.includes(action)) throw new Refused(409, "This is a Windows PC. That only works on a Linux PC.");
    if (!action && method === "PATCH") {
      if (!owner) throw new Refused(403, "Only the person who made it can rename it.");
      pcs.rename(id, cleanName((await bodyOf(request)).name, pc.name));
      return done();
    }
    if (!action && method === "DELETE") {
      if (!owner) throw new Refused(403, "Only the person who made it can delete it.");
      await pcs.remove(id);
      return done();
    }
    if (action === "rules" && method === "PATCH") {
      requireHost(person);
      changeRules(pcs.get(pc.root), await bodyOf(request));
      await pcs.applyLimits(pc.root);
      return done();
    }
    if (action === "restart" && method === "POST") {
      requireHost(person);
      await pcs.restart(pc.root);
      return done();
    }
    if (action === "link") {
      requireMay(person, pc, "invite", "invite others");
      if (method === "POST") {
        requireHost(person);
        pcs.renewInvite(id);
      }
      if (method === "GET" || method === "POST") return done({ link: share.link(pcs.get(pc.root).invite) });
    }
    if (action === "off" && method === "POST") {
      if (!rooms.mayStop(person, pc)) throw new Refused(403, "You can only turn it off when nobody else is in there.");
      await pcs.off(id);
      return done();
    }
    if (action === "give" && method === "POST") {
      requireHost(person);
      return done({ link: share.link(handover.offer(id), "give") });
    }
    if (action === "twin") {
      requireHost(person);
      if (method === "POST" && extra === "join") return done({ port: await twins.door(id), twin: pc.twin?.id });
      if (method === "POST") return done({ code: await twins.offer(id) });
      if (method === "DELETE") await twins.removeMember(id, extra);
      return done();
    }
    if (action === "people" && method === "DELETE") {
      requireHost(person);
      const other = guestFrom(extra, pc.root), shared = pcs.get(pc.root).twin;
      if (other.computer && shared?.owner === shared?.me && shared?.members.some((member) => member.key === other.computer)) await twins.removeMember(pc.root, other.computer);
      other.roots = other.roots.filter((root) => root !== pc.root);
      other.starts = other.starts?.filter((root) => root !== pc.root);
      pcs.renewInvite(pc.root);
      if (!other.roots.length) forget(other);
      else {
        store.save();
        rooms.kick(other.id, pc.root);
        rooms.changed();
      }
      return done();
    }
    if (action === "screens" && method === "DELETE") {
      await rooms.closeScreen(id, Number(extra), person, last === undefined ? undefined : Number(last));
      return done();
    }
    if (action === "dragged" && method === "GET") return done(await rooms.dragged(id, Number(url.searchParams.get("screen")), person));
    if (action === "dragged" && method === "POST") {
      const { to, paths } = await bodyOf(request), goal = requirePc(person, String(to));
      if (!Array.isArray(paths) || !paths.length || paths.length > 50 || !paths.every((path) => typeof path === "string" && /^[^/\0]/.test(path) && !path.split("/").includes(".."))) throw new Refused(400, "Choose a file first.");
      if (goal.id === id) await rooms.openOn(id, person, paths);
      else {
        requireStart(person, goal);
        for (const path of paths) await pcs.bring(id, goal.id, path);
      }
      return done();
    }
    if (action === "branch") requireMay(person, pc, "copies", "make copies");
    if (action === "merge" && !owner) requireMay(person, pc, "copies", "bring copies back");
    if (action === "programs" && method === "POST") requireMay(person, pc, "programs", "add programs");
    requireStart(person, pc);
    if (action === "saves" && !owner) requireMay(person, pc, "copies", "go back in time");
    if (action === "on" && method === "POST") {
      await pcs.on(id, (await bodyOf(request)).anyway === true && person.host);
      return done();
    }
    if (action === "branch" && method === "POST") {
      const name = cleanName((await bodyOf(request)).name, `${person.name}'s copy`);
      return done({ id: await pcs.branch(id, name, person.id) });
    }
    if (action === "merge" && method === "GET") {
      const goal = requirePc(person, url.searchParams.get("into") ?? pc.parent ?? "");
      requireStart(person, goal);
      return done(await pcs.planMerge(id, goal.id));
    }
    if (action === "merge" && method === "POST") {
      const body = await bodyOf(request);
      const choices = Object.fromEntries(Object.entries(body.choices ?? {}).filter(([, v]) => ["ours", "theirs", "both"].includes(v as string))) as Record<string, MergeChoice>;
      return done(await pcs.applyMerge(id, String(body.id), choices));
    }
    if (action === "wall" && method === "GET") {
      if (!existsSync(pcs.wallFile(id))) throw new Refused(404, "There is no picture.");
      return void response.writeHead(200, { "content-type": "image/jpeg", "cache-control": "private, max-age=86400" }).end(readFileSync(pcs.wallFile(id)));
    }
    if (action === "saves") {
      const agent = await pcs.on(id);
      if (extra && !/^\d{1,16}$/.test(extra)) throw new Refused(400, "This moment is no longer saved.");
      if (method === "GET" && !extra) return done(await agent.call({ op: "saves" }, 600_000));
      if (method === "GET" && last === "picture") {
        const data = await agent.call<string | null>({ op: "picture", save: extra, person: person.id });
        if (!data) throw new Refused(404, "There is no picture.");
        return void response.writeHead(200, { "content-type": "image/jpeg", "cache-control": "private, max-age=86400" }).end(Buffer.from(data, "base64"));
      }
      if (method === "GET") return done(await agent.call({ op: "preview", save: extra }, 120_000));
      const label = cleanName((await bodyOf(request)).label, "Saved by hand");
      if (method === "POST") return done(extra ? await pcs.goBack(id, extra, label) : { id: await agent.call({ op: "save", label }, 600_000) });
    }
    if (action === "programs") {
      const agent = await pcs.on(id);
      if (method === "GET") return done(await agent.call({ op: "installed" }));
      const names = (await bodyOf(request)).packages;
      if (!Array.isArray(names) || !names.length || names.length > 20) throw new Refused(400, "Choose a program first.");
      return done(await agent.call({ op: "install", packages: names.map(String), desktop: true }, 1_800_000));
    }
    if (action === "helper") {
      if (method === "POST") {
        const { text, part } = await bodyOf(request);
        if (!Number.isInteger(part) && !store.screensFor(person, pc)) throw new Refused(403, "The host does not allow more screens here.");
        helpers.start(person.id, person.name, id, String(text ?? ""), Number.isInteger(part) ? part : null);
      }
      else if (method === "DELETE") helpers.stop(person.id);
      else throw new Refused(404, "Not found.");
      return done();
    }
    if (action === "files" && method === "GET") {
      return done(await (await pcs.on(id)).call({ op: "list", path: url.searchParams.get("path") ?? "" }));
    }
    if (action === "incoming") {
      const name = `${person.id}/${extra}`, folder = url.searchParams.get("folder") ?? "";
      if (method === "DELETE") incoming.drop(name);
      else if (method === "PUT") {
        if (folder.includes("\0")) throw new Refused(400, "Choose a folder first.");
        await incoming.take(name, id, { folder, at: numberFrom(url.searchParams.get("at"), 0, config.uploadLimit), total: numberFrom(url.searchParams.get("total"), 1, config.uploadLimit) }, request);
      } else throw new Refused(404, "Not found.");
      return done();
    }
    if (action === "file") {
      const path = url.searchParams.get("path") ?? "";
      if (!path || path.includes("\0")) throw new Refused(400, "Choose a file first.");
      const folder = url.searchParams.get("folder") === "1";
      const name = (path.split("/").pop() || "home") + (folder ? ".tar.gz" : "");
      return sendDownload(response, name, () => pcs.download(id, path, response));
    }
    if (action === "save" && method === "GET") {
      return sendDownload(response, `${pc.name}.cloudpc`, () => pcs.save(id, response));
    }
    throw new Refused(404, "Not found.");
  }

  // The fixed link lives on the website, so its page may ask here who somebody is and then sign them in.
  async function welcome(request: IncomingMessage, response: ServerResponse, entering: boolean) {
    if (request.method !== "POST" || request.headers.origin !== config.site) throw new Refused(403, "This request came from another website.");
    response.setHeader("Access-Control-Allow-Origin", config.site);
    const body = await bodyOf(request, entering), pass = String(body.pass), pc = invitedTo(String(body.token));
    if (!/^[\w-]{32,64}$/.test(pass)) throw new Refused(400, "That request could not be read.");
    let person = store.personWith(pass);
    if (!person && body.name && !entering) person = store.addPerson(cleanName(body.name, "Guest"), false, pc.id, pass).person;
    if (person && !person.roots.includes(pc.id)) {
      person.roots.push(pc.id);
      store.save();
    }
    if (!entering) return reply(response, 200, { name: pc.name, known: !!person });
    if (!person) throw new Refused(401, "Open your invitation link to join.");
    signIn(response, request, `${person.id}.${pass}`);
    response.writeHead(303, { Location: `/pc/${pc.id}` }).end();
  }

  async function sendDownload(response: ServerResponse, name: string, work: () => Promise<void>) {
    response.setHeader("Content-Type", "application/octet-stream");
    response.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name).replaceAll("'", "%27")}`);
    response.setHeader("X-Content-Type-Options", "nosniff");
    await work();
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? "/", "http://host");
    let waiting = false;
    const beat = setInterval(() => {
      if (!waiting && (!request.complete || response.headersSent || response.hasHeader("Content-Disposition"))) return;
      if (!waiting) response.writeHead(200, JSON_HEAD);
      waiting = true;
      response.write(" ");
    }, BEAT);
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'none'");
    try {
      if (url.pathname === "/host") {
        if (!same(url.searchParams.get("key") ?? "", store.state.hostKey)) throw new Refused(403, "This host link is not valid.");
        if (!personOf(request)?.host) signIn(response, request, store.addPerson("Host", true).cookie);
        response.writeHead(303, { Location: "/" }).end();
      } else if (url.pathname.startsWith("/twin/")) {
        response.writeHead(302, { Location: `/pc/${twins.local(url.pathname.slice(6))?.id ?? ""}${url.search}` }).end();
      } else if (url.pathname === "/welcome" || url.pathname === "/welcome/in") await welcome(request, response, url.pathname.endsWith("/in"));
      else if (url.pathname.startsWith("/api/")) await api(request, response, url);
      else if (request.method === "GET") sendPage(url.pathname, response);
      else response.writeHead(405).end();
    } catch (problem) {
      if (response.headersSent && !waiting) return void response.destroy();
      const known = problem instanceof Refused;
      reply(response, known ? problem.status : 409, { error: (problem as Error).message, ...(problem instanceof Stale && { stale: true }) });
    } finally {
      clearInterval(beat);
      if (!request.complete) request.resume();
    }
  }

  function wire(server: Server) {
    server.on("request", (request, response) => void handle(request, response));
    server.requestTimeout = 0;
    server.on("upgrade", (request, socket, head) => {
      if (request.url === "/peer") return void sockets.handleUpgrade(request, socket, head, (ws) => void peers.wrap(createWebSocketStream(ws), false));
      const person = personOf(request);
      if (request.url !== "/live" || !request.headers.origin || !sameSite(request) || !person) return void socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      sockets.handleUpgrade(request, socket, head, (ws) => rooms.connect(ws, person));
    });
  }

  const server = createServer();
  wire(server);
  twins.web = server;
  return { server, store, setup, pcs, rooms, share, helpers, handover, peers, twins };
}
