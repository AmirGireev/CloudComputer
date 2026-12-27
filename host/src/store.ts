// Remembers the PCs and people on disk so everything is still there after a restart.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freeName } from "../../shared/names.ts";
import type { Rules, Settings } from "../../shared/protocol.ts";
import { config } from "./config.ts";

interface StoredTwin {
  id: string;
  owner: string;
  me: string;
  members: { key: string; name: string }[];
  seen: Record<string, { book: string; top: number }>;
  book: string;
  top: number;
  at: number;
  first?: boolean;
  on?: boolean;
  refused?: string[];
  beside?: string[];
}

export interface StoredPc {
  id: string;
  name: string;
  root: string;
  parent: string | null;
  image: string;
  layer?: string;
  card?: boolean;
  token: string;
  invite: string;
  createdBy: string;
  createdAt: number;
  given?: boolean;
  own?: boolean;
  steers?: Record<string, "whole" | "window">;
  wall?: string;
  rules?: Partial<Rules>;
  twin?: StoredTwin;
}

export interface StoredPerson {
  id: string;
  name: string;
  color: string;
  host: boolean;
  secret: string;
  roots: string[];
  starts?: string[];
  banned?: string[];
  computer?: string;
  pass?: string;
  device?: string;
}

interface State {
  hostKey: string;
  pcs: Record<string, StoredPc>;
  people: Record<string, StoredPerson>;
  settings?: Partial<Settings>;
  homeOpen?: boolean;
  internetOpen?: boolean;
  image?: string;
  identity?: string;
  linkKey?: string;
}

interface OldState {
  settings?: Partial<Rules & Settings>;
  people: Record<string, StoredPerson & { mayStart?: boolean }>;
  pcs: Record<string, StoredPc & { rules?: { copy?: boolean } }>;
}

export const MOST_PEOPLE = 8;
export const MOST_SCREENS = 4;
export const MOST_COPIES = 8;
const COLORS = ["#d9452b", "#1f6fd1", "#1c8a55", "#b3427f", "#c77a00", "#6a51c9", "#0f8593", "#7d5a3c"];
export const secret = () => randomBytes(24).toString("base64url");
export const shortId = () => randomBytes(5).toString("hex");
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export const same = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

export class Store {
  state: State;
  private readonly path: string;

  constructor(folder: string) {
    mkdirSync(folder, { recursive: true });
    this.path = join(folder, "state.json");
    try {
      this.state = JSON.parse(readFileSync(this.path, "utf8"));
    } catch (problem) {
      if ((problem as NodeJS.ErrnoException).code !== "ENOENT") throw problem;
      this.state = { hostKey: secret(), pcs: {}, people: {} };
      this.save();
    }
    this.update();
  }

  private update() {
    const old = this.state as OldState, { people, memoryGb, cpus, ...rest } = old.settings ?? {};
    const rules = JSON.parse(JSON.stringify({ people, memoryGb, cpus })) as Partial<Rules>;
    if (Object.keys(rules).length) {
      for (const pc of Object.values(this.state.pcs)) if (!pc.parent) pc.rules = { ...rules, ...pc.rules };
      this.state.settings = rest;
    }
    const allowed = Object.values(old.people).filter((person) => person.mayStart !== undefined);
    for (const person of allowed) {
      if (person.mayStart) person.starts = [...person.roots];
      delete person.mayStart;
    }
    const switched = Object.values(old.pcs).filter((pc) => pc.rules?.copy !== undefined);
    for (const { rules } of switched) {
      if (!rules!.copy) rules!.copies = 0;
      delete rules!.copy;
    }
    const names = new Set<string>(), twice = Object.values(this.state.people).filter(({ name }) => names.has(name) || !names.add(name));
    for (const person of twice) person.name = this.freeFor(person.name);
    if (Object.keys(rules).length || allowed.length || switched.length || twice.length) this.save();
  }

  save() {
    writeFileSync(`${this.path}.new`, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    renameSync(`${this.path}.new`, this.path);
  }

  identity() {
    if (!this.state.identity) {
      this.state.identity = randomBytes(32).toString("hex");
      this.save();
    }
    return this.state.identity;
  }

  linkKey() {
    if (!this.state.linkKey) {
      this.state.linkKey = secret();
      this.save();
    }
    return this.state.linkKey;
  }

  get settings(): Settings {
    return { running: config.running, autostart: false, ...this.state.settings };
  }

  rules(pc?: StoredPc): Rules {
    const own = pc && this.state.pcs[pc.root]?.rules;
    return { people: MOST_PEOPLE, screens: MOST_SCREENS, memoryGb: config.memoryGb, cpus: config.cpus, card: false, cardPicture: false, quality: "normal", copies: 5, start: false, programs: true, invite: true, ...own, ...(pc?.own && { copies: 0, start: false, programs: false }) };
  }

  addPerson(name: string, host: boolean, root?: string, pass?: string) {
    const near = Object.values(this.state.people).filter((p) => p.host || !root || p.roots.includes(root));
    const taken = (color: string) => near.reduce((sum, p) => sum + (p.color === color ? (p.host ? 2 : 1) : 0), 0);
    const color = COLORS.reduce((best, next) => (taken(next) < taken(best) ? next : best));
    const key = secret();
    const person: StoredPerson = { id: shortId(), name: this.freeFor(name), color, host, secret: hash(key), roots: root ? [root] : [], ...(pass && { pass: hash(pass) }) };
    this.state.people[person.id] = person;
    this.save();
    return { person, cookie: `${person.id}.${key}` };
  }

  // Two people with one name could not be told apart when one of them may do more.
  freeFor(name: string, self?: string) {
    const taken = new Set(Object.values(this.state.people).filter((p) => p.id !== self).map((p) => p.name));
    return taken.has(name) ? freeName(name, taken) : name;
  }

  personFrom(cookie: string | undefined) {
    const [id, key] = (cookie ?? "").split(".");
    const person = id && Object.hasOwn(this.state.people, id) ? this.state.people[id] : undefined;
    return person && key && (same(person.secret, hash(key)) || (person.pass && same(person.pass, hash(key)))) ? person : null;
  }

  personWith(pass: string) {
    return Object.values(this.state.people).find((person) => person.pass && same(person.pass, hash(pass)));
  }

  canUse(person: StoredPerson, pc: StoredPc) {
    return person.host || (person.roots.includes(pc.root) && !this.isBanned(person, pc));
  }

  isBanned(person: StoredPerson, pc: StoredPc) {
    return !person.host && person.banned?.includes(pc.root) === true;
  }

  // Whoever was banned has to be allowed again to control the computer of the host.
  ban(person: StoredPerson, root: string, on: boolean) {
    person.banned = [...(person.banned ?? []).filter((known) => known !== root), ...(on ? [root] : [])];
    if (on) for (const pc of this.family(root)) delete pc.steers?.[person.id];
    this.save();
  }

  owns(person: StoredPerson, pc: StoredPc) {
    return person.host || pc.createdBy === person.id;
  }

  mayStart(person: StoredPerson, pc: StoredPc) {
    return this.owns(person, pc) || this.rules(pc).start || person.starts?.includes(pc.root) === true;
  }

  may(person: StoredPerson, pc: StoredPc, what: "copies" | "programs" | "invite") {
    return person.host || !!this.rules(pc)[what];
  }

  screensFor(person: StoredPerson, pc: StoredPc) {
    return person.host ? MOST_SCREENS : Math.max(this.rules(pc).screens, pc.createdBy === person.id ? 1 : 0);
  }

  family(root: string) {
    return Object.values(this.state.pcs).filter((pc) => pc.root === root);
  }
}
