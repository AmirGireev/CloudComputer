// Remembers the PCs and people on disk so everything is still there after a restart.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface StoredPc {
  id: string;
  name: string;
  root: string;
  parent: string | null;
  image: string;
  token: string;
  invite: string;
  createdBy: string;
  createdAt: number;
}

export interface StoredPerson {
  id: string;
  name: string;
  color: string;
  host: boolean;
  secret: string;
  roots: string[];
}

interface State {
  hostKey: string;
  pcs: Record<string, StoredPc>;
  people: Record<string, StoredPerson>;
}

export const COLORS = ["#d9452b", "#1f6fd1", "#1c8a55", "#b3427f", "#c77a00", "#6a51c9", "#0f8593", "#7d5a3c"];
export const secret = () => randomBytes(24).toString("base64url");
export const shortId = () => randomBytes(5).toString("hex");
export const hash = (text: string) => createHash("sha256").update(text).digest("hex");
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
  }

  save() {
    writeFileSync(`${this.path}.new`, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    renameSync(`${this.path}.new`, this.path);
  }

  addPerson(name: string, host: boolean, root?: string) {
    const used = Object.values(this.state.people).filter((p) => p.host || !root || p.roots.includes(root)).map((p) => p.color);
    const color = COLORS.find((c) => !used.includes(c)) ?? COLORS[used.length % COLORS.length]!;
    const key = secret();
    const person: StoredPerson = { id: shortId(), name, color, host, secret: hash(key), roots: root ? [root] : [] };
    this.state.people[person.id] = person;
    this.save();
    return { person, cookie: `${person.id}.${key}` };
  }

  personFrom(cookie: string | undefined) {
    const [id, key] = (cookie ?? "").split(".");
    const person = id && Object.hasOwn(this.state.people, id) ? this.state.people[id] : undefined;
    return person && key && same(person.secret, hash(key)) ? person : null;
  }

  canUse(person: StoredPerson, pc: StoredPc) {
    return person.host || person.roots.includes(pc.root);
  }
}
