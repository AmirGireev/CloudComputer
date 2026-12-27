// Creates, starts, copies, merges and saves the shared PCs.
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { freeName } from "../../shared/names.ts";
import type { FileList, MergeChoice, MergePlan, MergeResult, PcStatus, Rules } from "../../shared/protocol.ts";
import { isWall, wallOf } from "../../shared/walls.ts";
import { Agent } from "./agent.ts";
import { config } from "./config.ts";
import { docker, DockerError, pipeBetween, pipeInto, pipeOut } from "./docker.ts";
import { NETWORK, protectNetwork } from "./setup.ts";
import { secret, shortId, type Store, type StoredPc } from "./store.ts";

const SHARED = /^[ACD] (\/home\/pc|\/usr\/local|\/opt|\/srv)\//;
const AGENT_VERSION = 10, QUIET = 90_000;
const EXPORT_SKIP = [".cache", ".mozilla", ".config/mozilla", ".config/google-chrome", ".config/accounts", ".config/Code", ".local/share/Trash", ".config/pulse"];

interface Live {
  status: PcStatus;
  note: string;
  agent: Agent | null;
}

interface PendingMerge {
  branch: string;
  target: string;
  folder: string;
  paths: string[];
  programs: string[];
}

export const container = (id: string) => `cloudpc-${id}`;

export function cleanName(name: unknown, fallback: string) {
  const text = String(name ?? "").replace(/[\p{C}<>]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
  return text || fallback;
}

export class Pcs {
  readonly live = new Map<string, Live>();
  onChange = () => {};
  onAgent = (_pc: StoredPc, _agent: Agent) => {};
  onGone = (_id: string) => {};
  beforeOn = async (_pc: StoredPc, _anyway: boolean) => {};
  beforeOff = async (_pc: StoredPc, _agent: Agent) => {};
  onRemove = async (_pc: StoredPc) => {};
  needDocker = async (_waiting: () => void, _background: boolean) => {};
  private hidden = new Map<string, { agent: Agent; timer?: NodeJS.Timeout }>();
  private holds = new Map<string, number>();
  private turns = new Map<string, Promise<unknown>>();
  private starting = new Map<string, Promise<Agent>>();
  private guarding: Promise<void> | null = null;
  private merges = new Map<string, PendingMerge>();
  private readonly store: Store;
  readonly image: () => string;
  private readonly card: () => Promise<string[]>;

  constructor(store: Store, image: () => string, card: () => Promise<string[]>) {
    this.store = store;
    this.image = image;
    this.card = card;
    for (const id of Object.keys(store.state.pcs)) this.live.set(id, { status: "off", note: "", agent: null });
  }

  get(id: string) {
    const pc = Object.hasOwn(this.store.state.pcs, id) ? this.store.state.pcs[id] : undefined;
    if (!pc) throw new Error("this PC no longer exists");
    return pc;
  }

  state(id: string) {
    return this.live.get(id)!;
  }

  private set(id: string, change: Partial<Live>) {
    const live = this.live.get(id);
    if (!live) return;
    Object.assign(live, change);
    this.onChange();
  }

  running() {
    return [...this.live].filter(([, pc]) => pc.status !== "off" && pc.status !== "error").map(([id]) => id);
  }

  async recover() {
    const running = (await docker(["ps", "--filter", "label=cloudpc", "--format", "{{.Names}}"])).split("\n");
    await Promise.allSettled(Object.values(this.store.state.pcs).filter((pc) => running.includes(container(pc.id))).map((pc) => (pc.twin && !pc.twin.on ? docker(["stop", "-t", "8", container(pc.id)]) : this.on(pc.id, true))));
  }

  async create(name: string, by: string) {
    const id = this.plan(name, by);
    await this.on(id);
    return id;
  }

  plan(name: string, by: string, rules?: Partial<Rules>, own = false) {
    const id = shortId();
    this.add({ id, name, root: id, parent: null, image: own ? "" : this.image(), token: secret(), invite: secret(), createdBy: by, createdAt: Date.now(), rules, ...(own && { own }) });
    if (!own) this.on(id).catch(() => {});
    return id;
  }

  show(id: string, on: boolean) {
    this.set(id, { status: on ? "on" : "off", note: "" });
  }

  async restart(root: string) {
    await Promise.all(this.store.family(root).filter((pc) => this.state(pc.id).agent).map(async ({ id }) => {
      await this.off(id);
      await this.on(id);
    }));
  }

  note(id: string, note: string) {
    this.set(id, { note });
  }

  add(pc: StoredPc) {
    this.store.state.pcs[pc.id] = pc;
    this.store.save();
    this.live.set(pc.id, { status: "off", note: "", agent: null });
    this.onChange();
  }

  on(id: string, anyway = false) {
    const agent = this.live.get(id)?.agent;
    if (agent) return Promise.resolve(agent);
    const pc = this.get(id);
    if (pc.own) return Promise.reject(new Error(`${pc.name} is not shown right now.`));
    let task = this.starting.get(id);
    if (!task) {
      task = this.boot(pc, anyway).finally(() => this.starting.delete(id));
      this.starting.set(id, task);
    }
    return task;
  }

  private turn<T>(id: string, work: () => Promise<T>) {
    const next = (this.turns.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
    this.turns.set(id, next.catch(() => {}));
    return next;
  }

  private async docker(id: string, background = false) {
    let told = false;
    try {
      await this.needDocker(() => (told = true, this.note(id, "Starting Docker. This takes up to a minute.")), background);
    } finally {
      if (told) this.note(id, "");
    }
  }

  private async raise(pc: StoredPc, background = false) {
    await this.docker(pc.id, background);
    const name = container(pc.id);
    const stateOf = async (name: string) => (await docker(["ps", "-a", "--filter", `name=^${name}$`, "--format", "{{.State}}"])).trim();
    let known = await stateOf(name);
    if (!known && (await stateOf(`${name}-old`))) {
      await docker(["rename", `${name}-old`, name]);
      known = "exited";
    }
    await this.protect();
    const wanted = await this.wantsCard(pc);
    if (known !== "running") {
      if (known && wanted && !pc.card) await this.rebuild(pc, true).catch((problem) => console.error("no graphics card for this PC:", problem.message));
      if (!known) await this.first(pc, wanted);
      else {
        await this.limit(pc.id, false);
        await docker(["start", name]).catch(async (problem) => {
          if (!pc.card) throw problem;
          await this.rebuild(pc, false);
        });
      }
    }
    const port = async () => Number(/127\.0\.0\.1:(\d+)/.exec(await docker(["port", name, "7000/tcp"]))?.[1]);
    let agent = await Agent.open(await port(), pc.token, 45_000);
    if (agent.version !== AGENT_VERSION) {
      agent.close();
      await docker(["restart", "-t", "8", name]);
      agent = await Agent.open(await port(), pc.token, 45_000);
    }
    if (pc.card) await this.tellCard(pc, agent);
    await this.tellQuality(pc, agent);
    await this.learnWall(pc, agent);
    return agent;
  }

  private async wantsCard(pc: StoredPc) {
    const { card, cardPicture } = this.store.rules(pc);
    return (card || cardPicture) && (await this.card()).length > 0;
  }

  private async first(pc: StoredPc, card: boolean) {
    await docker(await this.runArguments(pc, card)).catch(async (problem) => {
      if (!card) throw problem;
      await docker(["rm", "-f", container(pc.id)]);
      card = false;
      await docker(await this.runArguments(pc, card));
    });
    pc.card = card;
    this.store.save();
  }

  // Docker cannot give a card to a PC that exists, so the PC moves into a new container with everything that is in it.
  private async rebuild(pc: StoredPc, card: boolean) {
    const name = container(pc.id), old = `${name}-old`, before = pc.layer, layer = `cloudpc/layer:${pc.id}-${Date.now().toString(36)}`;
    this.note(pc.id, card ? "Adding the graphics card. This can take minutes." : "Going on without the graphics card");
    await docker(["rm", "-f", old]).catch(() => {});
    const diff = await docker(["diff", name]);
    await docker(["commit", name, layer]);
    await docker(["rename", name, old]);
    try {
      await docker(await this.runArguments({ ...pc, layer }, card));
    } catch (problem) {
      await docker(["rm", "-f", name]).catch(() => {});
      await docker(["rename", old, name]);
      await docker(["rmi", layer]).catch(() => {});
      throw problem;
    } finally {
      this.note(pc.id, "");
    }
    appendFileSync(this.touchedFile(pc.id), `${diff}\n`);
    Object.assign(pc, { layer, card });
    this.store.save();
    await docker(["rm", "-f", old]).catch(() => {});
    if (before) await docker(["rmi", before]).catch(() => {});
  }

  wallFile(id: string) {
    return join(config.data, `wall-${id}.jpg`);
  }

  wallAt(pc: StoredPc) {
    const wall = pc.wall ?? wallOf(pc.id);
    return isWall(wall) ? `/walls/${wall}.jpg` : `/api/pcs/${pc.id}/wall?${wall}`;
  }

  // The PC says which background it really has, because somebody can choose another one inside.
  private async learnWall(pc: StoredPc, agent: Agent) {
    try {
      const { name, picture } = await agent.call<{ name: string; picture?: string }>({ op: "wall", name: isWall(pc.wall) ? pc.wall : wallOf(pc.id) }, 10_000);
      const bytes = picture ? Buffer.from(picture, "base64") : null, wall = bytes ? createHash("sha1").update(bytes).digest("hex").slice(0, 12) : name;
      if (wall === pc.wall || (!bytes && !isWall(wall))) return;
      if (bytes) writeFileSync(this.wallFile(pc.id), bytes);
      pc.wall = wall;
      this.store.save();
      this.onChange();
    } catch (problem) {
      console.error("the background is not known:", (problem as Error).message);
    }
  }

  private touchedFile(id: string) {
    return join(config.data, `touched-${id}.txt`);
  }

  async touched(id: string) {
    let before = "";
    try {
      before = readFileSync(this.touchedFile(id), "utf8");
    } catch {}
    const diff = `${before}${await docker(["diff", container(id)])}`;
    return diff.split("\n").filter((line) => SHARED.test(line)).map((line) => line.slice(2));
  }

  private async tellCard(pc: StoredPc, agent: Agent) {
    const { card, cardPicture } = this.store.rules(pc);
    await agent.call({ op: "card", programs: card, picture: cardPicture }, 60_000).catch((problem) => console.error("the graphics card is not used:", problem.message));
  }

  private async tellQuality(pc: StoredPc, agent: Agent) {
    await agent.call({ op: "quality", name: this.store.rules(pc).quality });
  }

  quiet(id: string): Promise<Agent> {
    const ready = () => this.live.get(id)?.agent ?? this.hidden.get(id)?.agent;
    const agent = ready();
    if (agent) return (this.restQuiet(id), Promise.resolve(agent));
    return this.turn(id, async () => {
      const known = ready();
      if (known) return known;
      const agent = await this.raise(this.get(id), true);
      this.hide(id, agent);
      return agent;
    });
  }

  private hide(id: string, agent: Agent) {
    this.hidden.set(id, { agent });
    agent.on("closed", () => {
      if (this.hidden.get(id)?.agent === agent) this.unhide(id);
    });
    this.restQuiet(id);
  }

  private unhide(id: string) {
    const known = this.hidden.get(id);
    clearTimeout(known?.timer);
    this.hidden.delete(id);
    return known?.agent;
  }

  private restQuiet(id: string) {
    const known = this.hidden.get(id);
    if (!known) return;
    clearTimeout(known.timer);
    known.timer = setTimeout(() => void this.turn(id, () => this.endQuiet(id)).catch(() => {}), QUIET);
  }

  holdQuiet(id: string) {
    const hold = (change: number) => {
      this.holds.set(id, Math.max(0, (this.holds.get(id) ?? 0) + change));
      this.restQuiet(id);
    };
    hold(1);
    return () => hold(-1);
  }

  private async endQuiet(id: string) {
    if (!this.hidden.has(id) || this.live.get(id)?.agent || this.starting.has(id)) return;
    if (this.holds.get(id)) return this.restQuiet(id);
    this.unhide(id)!.close();
    await docker(["stop", "-t", "8", container(id)]).catch(() => {});
  }

  async restAll() {
    this.holds.clear();
    await Promise.allSettled([...this.hidden.keys()].map((id) => this.turn(id, () => this.endQuiet(id))));
  }

  private async boot(pc: StoredPc, anyway: boolean) {
    this.set(pc.id, { status: "starting", note: "" });
    try {
      const running = [...this.live.values()].filter((l) => l.agent).length, most = this.store.settings.running;
      if (running >= most) throw new Error(`Only ${most} ${most === 1 ? "PC" : "PCs"} can run at the same time. Turn one off first.`);
      await this.beforeOn(pc, anyway);
      const agent = await this.turn(pc.id, async () => this.unhide(pc.id) ?? this.raise(pc));
      agent.on("closed", () => {
        if (this.live.get(pc.id)?.agent !== agent) return;
        this.set(pc.id, { agent: null, status: "off" });
        this.onGone(pc.id);
      });
      if (pc.given || pc.twin) {
        delete pc.given;
        if (pc.twin) pc.twin.on = true;
        this.store.save();
      }
      this.set(pc.id, { status: "on", agent });
      this.onAgent(pc, agent);
      return agent;
    } catch (problem) {
      const held = pc.twin && !(problem instanceof DockerError);
      this.set(pc.id, held ? { status: "off", note: "" } : { status: "error", note: (problem as Error).message.split("\n")[0]! });
      throw problem;
    }
  }

  async applyLimits(root: string) {
    await Promise.all([...this.live].filter(([id, l]) => l.agent && this.get(id).root === root).map(async ([id, l]) => {
      await this.limit(id, true);
      if (this.get(id).card) await this.tellCard(this.get(id), l.agent!);
      await this.tellQuality(this.get(id), l.agent!);
    }));
  }

  private async limit(id: string, inUse: boolean) {
    const name = container(id), { memoryGb, cpus } = this.store.rules(this.get(id));
    const now = Number(await docker(["inspect", name, "--format", "{{.HostConfig.Memory}}"]));
    const memory = inUse && memoryGb * 2 ** 30 < now ? [] : ["--memory", `${memoryGb}g`, "--memory-swap", `${memoryGb * 2}g`];
    await docker(["update", "--cpus", String(cpus), ...memory, name]);
  }

  private protect() {
    this.guarding ??= protectNetwork(this.image()).finally(() => (this.guarding = null));
    return this.guarding;
  }

  private async runArguments(pc: StoredPc, card: boolean) {
    const { memoryGb, cpus } = this.store.rules(pc);
    const limits = ["--memory", `${memoryGb}g`, "--memory-swap", `${memoryGb * 2}g`, "--cpus", String(cpus), "--pids-limit", "3000", "--shm-size", "1g", "--security-opt", `seccomp=${config.image}/seccomp.json`];
    return [
      "run", "-d", "--init", "--name", container(pc.id), "--hostname", "cloud-pc", "--label", "cloudpc", "--network", NETWORK, ...limits, ...(card ? await this.card() : []),
      "--cap-drop", "NET_RAW", "--cap-drop", "MKNOD", "-p", "127.0.0.1::7000", "-e", `CLOUDPC_TOKEN=${pc.token}`, "-e", `CLOUDPC_ID=${pc.id}`,
      "-e", `TZ=${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
      "--mount", `type=bind,source=${config.image}/agent,target=/opt/cloudpc/agent,readonly`,
      "--mount", `type=volume,source=${container(pc.id)}-history,target=/var/lib/cloudpc/history,volume-nocopy`, pc.layer ?? pc.image,
    ];
  }

  async off(id: string) {
    this.get(id);
    await this.starting.get(id)?.catch(() => {});
    const { agent } = this.state(id), pc = this.get(id);
    if (agent && pc.twin) this.hide(id, agent);
    this.set(id, { status: "busy", note: "Turning off", agent: null });
    this.onGone(id);
    if (pc.own) return this.show(id, false);
    if (agent) await this.learnWall(pc, agent);
    if (agent) await this.beforeOff(pc, agent);
    if (pc.twin) {
      pc.twin.on = false;
      this.store.save();
    }
    await this.turn(id, async () => {
      if (this.holds.get(id) && this.hidden.has(id)) return this.restQuiet(id);
      this.unhide(id);
      agent?.close();
      await docker(["stop", "-t", "8", container(id)]).catch(() => {});
    });
    this.set(id, { status: "off", note: "" });
  }

  async remove(id: string) {
    const pc = this.get(id);
    if (Object.values(this.store.state.pcs).some((other) => other.parent === id)) throw new Error("Delete its copies first.");
    await this.off(id);
    await this.onRemove(pc);
    if (!pc.own) {
      await this.docker(id).catch(() => {});
      await this.clear(pc);
    }
    delete this.store.state.pcs[id];
    this.live.delete(id);
    for (const person of Object.values(this.store.state.people)) {
      person.roots = person.roots.filter((root) => root !== id);
      if (person.starts) person.starts = person.starts.filter((root) => root !== id);
      if (person.banned) person.banned = person.banned.filter((root) => root !== id);
    }
    this.store.save();
    this.onChange();
  }

  private async clear(pc: StoredPc) {
    const name = container(pc.id);
    this.hidden.get(pc.id)?.agent.close();
    for (const command of [["rm", "-f", name], ["rm", "-f", `${name}-old`], ["volume", "rm", `${name}-history`]]) await docker(command).catch(() => {});
    for (const image of [pc.layer, pc.parent && pc.image]) if (image) await docker(["rmi", image]).catch(() => {});
    for (const file of [this.touchedFile(pc.id), this.wallFile(pc.id)]) rmSync(file, { force: true });
    if (pc.parent) await this.live.get(pc.parent)?.agent?.call({ op: "forget", branch: pc.id }).catch(() => {});
  }

  rename(id: string, name: string) {
    this.get(id).name = name;
    this.store.save();
    this.onChange();
  }

  markGiven(id: string) {
    this.get(id).given = true;
    this.store.save();
    this.onChange();
  }

  renewInvite(id: string) {
    this.get(this.get(id).root).invite = secret();
    this.store.save();
    this.onChange();
  }

  async branch(id: string, name: string, by: string) {
    const from = this.get(id);
    if (from.twin?.first) throw new Error(`${from.name} is still being copied to this computer.`);
    const { copies } = this.store.rules(from);
    if (this.store.family(from.root).length > copies) throw new Error(copies ? `There can be ${copies} ${copies === 1 ? "copy" : "copies"} of this PC. Delete one first.` : "Copies are turned off for this PC.");
    if (from.twin) await this.docker(id);
    else await this.on(id);
    const copy = shortId();
    const image = `cloudpc/branch:${copy}`;
    this.note(id, "Making a copy");
    try {
      await docker(["commit", container(id), image]);
    } finally {
      this.note(id, "");
    }
    this.add({ id: copy, name, root: from.root, parent: id, image, token: secret(), invite: "", createdBy: by, createdAt: Date.now(), wall: isWall(from.wall) ? from.wall : wallOf(id) });
    await this.on(copy);
    return copy;
  }

  private baseOf(from: StoredPc, into: StoredPc) {
    let step = into;
    while (step.parent && step.parent !== from.id) step = this.get(step.parent);
    return step.parent === from.id ? step.image : from.image;
  }

  async planMerge(id: string, into: string): Promise<MergePlan> {
    const pc = this.get(id), goal = this.get(into);
    if (id === into || pc.root !== goal.root) throw new Error("Choose two PCs that belong together.");
    const [branch, target] = await Promise.all([this.on(id), this.on(into)]);
    for (const [old, merge] of this.merges) if (merge.branch === id) await this.dropMerge(old);
    const merge = randomUUID();
    const folder = `/var/lib/cloudpc/merge-${merge}`;
    const from = container(id), to = container(into);
    const [touched, before] = await Promise.all([this.touched(id), target.call<string[]>({ op: "mergedBefore", branch: id })]);
    const { changed, gone } = await branch.call<{ changed: string[]; gone: string[] }>({ op: "changed", paths: [...new Set([...touched, ...before])] }, 120_000);
    const paths = [...changed, ...gone];
    const [added, present] = await Promise.all([
      branch.call<string[]>({ op: "newPackages", name: pc.parent ? id : "image" }), target.call<string[]>({ op: "installed" }),
    ]);
    const programs = added.filter((name) => !present.includes(name));
    await docker(["exec", to, "mkdir", "-p", `${folder}/base`, `${folder}/theirs`, `${folder}/debs`]);
    const pack = (...how: string[]) => ["tar", ...how, "--ignore-failed-read", "--null", "-cf", "-", "-T", "-"];
    const unpack = (place: string) => ["exec", "-i", to, "tar", "-xf", "-", "-C", `${folder}/${place}`];
    const list = (names: string[]) => names.map((name) => `${name}\0`).join("");
    const work: Promise<void>[] = [];
    if (changed.length) work.push(pipeBetween(["exec", "-i", from, ...pack("--no-recursion")], list(changed), unpack("theirs"), [0, 1]));
    if (paths.length) work.push(pipeBetween(["run", "--rm", "-i", "--network", "none", "--entrypoint", "tar", this.baseOf(pc, goal), ...pack().slice(1)], list(paths), unpack("base"), [0, 1, 2]));
    if (programs.length) {
      const collect = `cd /var/cache/apt/archives && while read -r p; do ls "$p"_*.deb 2>/dev/null; done | tar -cf - -T -`;
      work.push(pipeBetween(["exec", "-i", from, "sh", "-c", collect], programs.join("\n") + "\n", unpack("debs")));
    }
    this.merges.set(merge, { branch: id, target: into, folder, paths, programs });
    try {
      await Promise.all(work);
      const files = await target.call<MergePlan["files"]>({ op: "plan", folder, branch: id, paths }, 120_000);
      return { id: merge, files, programs };
    } catch (problem) {
      await this.dropMerge(merge);
      throw problem;
    }
  }

  async applyMerge(id: string, merge: string, choices: Record<string, MergeChoice>): Promise<MergeResult> {
    const plan = this.merges.get(merge);
    if (!plan || plan.branch !== id) throw new Error("This comparison is out of date. Compare again.");
    const target = await this.on(plan.target);
    this.note(plan.target, `Merging ${this.get(id).name}`);
    try {
      const undo = await target.call<string | null>({ op: "save", label: `Before merging ${this.get(id).name}`, kind: "merge" }, 600_000);
      const done = plan.programs.length
        ? await target.call<{ installed: string[]; failed: string[] }>({ op: "install", packages: plan.programs, folder: `${plan.folder}/debs` }, 1_800_000)
        : { installed: [], failed: [] };
      const merged = await target.call<Pick<MergeResult, "counts" | "skipped">>(
        { op: "merge", folder: plan.folder, branch: id, paths: plan.paths, choices, label: this.get(id).name }, 300_000,
      );
      return { ...merged, ...done, undo };
    } finally {
      this.note(plan.target, "");
      await this.dropMerge(merge);
    }
  }

  private async dropMerge(merge: string) {
    const plan = this.merges.get(merge);
    this.merges.delete(merge);
    await this.live.get(plan?.target ?? "")?.agent?.call({ op: "clean", folder: plan!.folder }).catch(() => {});
  }

  async goBack(id: string, save: string, label: string) {
    const agent = await this.on(id);
    if (this.state(id).note) throw new Error("This PC is busy. Try again in a moment.");
    this.note(id, "Going back in time");
    try {
      return await agent.call<{ count: number; failed: string[]; programs: string[] }>({ op: "back", save, label }, 1_800_000);
    } finally {
      this.note(id, "");
    }
  }

  async bring(from: string, to: string, path: string) {
    const agent = await this.on(to), name = path.split("/").pop()!, folder = path.split("/").slice(0, -1).join("/");
    const there = new Set((await agent.call<FileList>({ op: "list", path: "Desktop" })).items.map((item) => item.name));
    const goal = there.has(name) ? freeName(name, there) : name;
    await pipeBetween(["exec", "-u", "pc", container(from), "tar", "-C", `/home/pc/${folder}`, "-c", "--", name], "",
      ["exec", "-i", "-u", "pc", container(to), "sh", "-c", 'd=$(mktemp -d /home/pc/.bring-XXXXXX) && tar -x -C "$d" && mv -T -- "$d/$1" "/home/pc/Desktop/$2"; r=$?; rm -rf "$d"; exit $r', "bring", name, goal]);
    return goal;
  }

  async download(id: string, path: string, target: Writable) {
    const script = 'full=$(realpath -e -- "/home/pc/$1") || exit 3; case "$full" in /home/pc/*) ;; *) exit 3;; esac; if [ -d "$full" ]; then exec tar -czf - -C "$(dirname -- "$full")" -- "$(basename -- "$full")"; else exec cat -- "$full"; fi';
    await pipeOut(["exec", "-u", "pc", container(id), "sh", "-c", script, "sh", path], target);
  }

  async save(id: string, target: Writable) {
    const agent = await this.on(id);
    const programs = await agent.call<string[]>({ op: "newPackages", name: "image" });
    const about = JSON.stringify({ format: 1, name: this.get(id).name, savedAt: Date.now(), programs });
    const skip = EXPORT_SKIP.map((path) => `--exclude=home/pc/${path}`).join(" ");
    const script = `set -e; d=$(mktemp -d); cat > "$d/cloudpc.json"; tar -czf - ${skip} -C "$d" cloudpc.json -C / home/pc; rm -r "$d"`;
    await pipeOut(["exec", "-i", container(id), "sh", "-c", script], target, about, [0, 1]);
  }

  async open(source: Readable, by: string) {
    const id = await this.create("Opened PC", by);
    try {
      this.set(id, { status: "busy", note: "Unpacking files" });
      const inside = container(id);
      await pipeInto(["exec", "-i", "-u", "pc", inside, "sh", "-c", "cat > /tmp/open.tgz"], source);
      const about = JSON.parse(await docker(["exec", "-u", "pc", inside, "tar", "-xzOf", "/tmp/open.tgz", "cloudpc.json"]));
      if (about.format !== 1) throw new Error("This file was not saved by Cloud-PC.");
      await docker(["exec", "-u", "pc", inside, "tar", "-xzf", "/tmp/open.tgz", "-C", "/home/pc", "--strip-components=2", "home/pc"]);
      await docker(["exec", "-u", "pc", inside, "rm", "/tmp/open.tgz"]);
      this.rename(id, cleanName(about.name, "Opened PC"));
      const programs = Array.isArray(about.programs) ? about.programs.map(String) : [];
      this.note(id, "Installing programs");
      const result = await this.state(id).agent!.call<{ failed: string[] }>({ op: "install", packages: programs }, 1_800_000);
      this.set(id, { status: "on", note: "" });
      return { id, failed: result.failed };
    } catch (problem) {
      await this.remove(id).catch(() => {});
      throw problem instanceof SyntaxError || /cloudpc\.json|gzip|tar:/.test((problem as Error).message) ? new Error("This file was not saved by Cloud-PC.") : problem;
    }
  }
}
