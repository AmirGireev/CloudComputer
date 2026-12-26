// Creates, starts, copies, merges and saves the shared PCs.
import { randomUUID } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { MergeChoice, MergePlan, MergeResult, PcStatus } from "../../shared/protocol.ts";
import { Agent } from "./agent.ts";
import { config } from "./config.ts";
import { docker, finished, pipeBetween, pipeInto, pipeOut, start } from "./docker.ts";
import { NETWORK, protectNetwork } from "./setup.ts";
import { secret, shortId, type Store, type StoredPc } from "./store.ts";

const SHARED = /^[ACD] (\/home\/pc|\/usr\/local|\/opt|\/srv)\//;
const EXPORT_SKIP = [".cache", ".mozilla", ".config/mozilla", ".config/google-chrome", ".config/Code", ".local/share/Trash", ".config/pulse"];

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

const container = (id: string) => `cloudpc-${id}`;

export function cleanName(name: unknown, fallback: string) {
  const text = String(name ?? "").replace(/[\p{C}<>]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
  return text || fallback;
}

export class Pcs {
  readonly live = new Map<string, Live>();
  onChange = () => {};
  onAgent = (_pc: StoredPc, _agent: Agent) => {};
  onGone = (_id: string) => {};
  private starting = new Map<string, Promise<Agent>>();
  private guarding: Promise<void> | null = null;
  private merges = new Map<string, PendingMerge>();
  private readonly store: Store;
  private readonly image: () => string;

  constructor(store: Store, image: () => string) {
    this.store = store;
    this.image = image;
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

  children(id: string) {
    return Object.values(this.store.state.pcs).filter((pc) => pc.parent === id);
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
    await Promise.allSettled(Object.keys(this.store.state.pcs).filter((id) => running.includes(container(id))).map((id) => this.on(id)));
  }

  async create(name: string, by: string) {
    const id = shortId();
    this.add({ id, name, root: id, parent: null, image: this.image(), token: secret(), invite: secret(), createdBy: by, createdAt: Date.now() });
    await this.on(id);
    return id;
  }

  private add(pc: StoredPc) {
    this.store.state.pcs[pc.id] = pc;
    this.store.save();
    this.live.set(pc.id, { status: "off", note: "", agent: null });
    this.onChange();
  }

  on(id: string) {
    const agent = this.live.get(id)?.agent;
    if (agent) return Promise.resolve(agent);
    let task = this.starting.get(id);
    if (!task) {
      task = this.boot(this.get(id)).finally(() => this.starting.delete(id));
      this.starting.set(id, task);
    }
    return task;
  }

  private async boot(pc: StoredPc) {
    const name = container(pc.id);
    this.set(pc.id, { status: "starting", note: "" });
    try {
      const known = (await docker(["ps", "-a", "--filter", `name=^${name}$`, "--format", "{{.State}}"])).trim();
      await this.protect();
      if (known !== "running") {
        const running = [...this.live.values()].filter((l) => l.agent).length, most = this.store.settings.running;
        if (running >= most) throw new Error(`Only ${most} ${most === 1 ? "PC" : "PCs"} can run at the same time. Turn one off first.`);
        if (known) {
          await this.limit(pc.id, false);
          await docker(["start", name]);
        }
        else await docker(this.runArguments(pc));
      }
      const port = Number(/127\.0\.0\.1:(\d+)/.exec(await docker(["port", name, "7000/tcp"]))?.[1]);
      const agent = await Agent.open(port, pc.token, 45_000);
      agent.on("closed", () => {
        if (this.live.get(pc.id)?.agent !== agent) return;
        this.set(pc.id, { agent: null, status: "off" });
        this.onGone(pc.id);
      });
      if (pc.given) {
        delete pc.given;
        this.store.save();
      }
      this.set(pc.id, { status: "on", agent });
      this.onAgent(pc, agent);
      return agent;
    } catch (problem) {
      this.set(pc.id, { status: "error", note: (problem as Error).message.split("\n")[0]! });
      throw problem;
    }
  }

  async applyLimits() {
    await Promise.all([...this.live].filter(([, l]) => l.agent).map(([id]) => this.limit(id, true)));
  }

  private async limit(id: string, inUse: boolean) {
    const name = container(id), { memoryGb, cpus } = this.store.settings;
    const now = Number(await docker(["inspect", name, "--format", "{{.HostConfig.Memory}}"]));
    const memory = inUse && memoryGb * 2 ** 30 < now ? [] : ["--memory", `${memoryGb}g`, "--memory-swap", `${memoryGb * 2}g`];
    await docker(["update", "--cpus", String(cpus), ...memory, name]);
  }

  private protect() {
    this.guarding ??= protectNetwork(this.image()).finally(() => (this.guarding = null));
    return this.guarding;
  }

  private runArguments(pc: StoredPc) {
    const { memoryGb, cpus } = this.store.settings;
    const limits = ["--memory", `${memoryGb}g`, "--memory-swap", `${memoryGb * 2}g`, "--cpus", String(cpus), "--pids-limit", "3000", "--shm-size", "1g"];
    return [
      "run", "-d", "--init", "--name", container(pc.id), "--hostname", "cloud-pc", "--label", "cloudpc", "--network", NETWORK, ...limits,
      "--cap-drop", "NET_RAW", "--cap-drop", "MKNOD", "-p", "127.0.0.1::7000", "-e", `CLOUDPC_TOKEN=${pc.token}`, "-e", `CLOUDPC_ID=${pc.id}`,
      "-e", `TZ=${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
      "--mount", `type=bind,source=${config.image}/agent,target=/opt/cloudpc/agent,readonly`, pc.image,
    ];
  }

  async off(id: string) {
    this.get(id);
    await this.starting.get(id)?.catch(() => {});
    const { agent } = this.state(id);
    this.set(id, { status: "busy", note: "Turning off", agent: null });
    this.onGone(id);
    agent?.close();
    await docker(["stop", "-t", "8", container(id)]).catch(() => {});
    this.set(id, { status: "off", note: "" });
  }

  async remove(id: string) {
    const pc = this.get(id);
    if (this.children(id).length) throw new Error("Delete its copies first.");
    await this.off(id);
    await docker(["rm", "-f", container(id)]).catch(() => {});
    if (pc.parent) await docker(["rmi", pc.image]).catch(() => {});
    if (pc.parent) await this.live.get(pc.parent)?.agent?.call({ op: "forget", branch: id }).catch(() => {});
    delete this.store.state.pcs[id];
    this.live.delete(id);
    for (const person of Object.values(this.store.state.people)) person.roots = person.roots.filter((root) => root !== id);
    this.store.save();
    this.onChange();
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
    await this.on(id);
    const copy = shortId();
    const image = `cloudpc/branch:${copy}`;
    this.set(id, { note: "Making a copy" });
    try {
      await docker(["commit", container(id), image]);
    } finally {
      this.set(id, { note: "" });
    }
    this.add({ id: copy, name, root: from.root, parent: id, image, token: secret(), invite: "", createdBy: by, createdAt: Date.now() });
    await this.on(copy);
    return copy;
  }

  async planMerge(id: string): Promise<MergePlan> {
    const pc = this.get(id);
    if (!pc.parent) throw new Error("Only a copy can be brought back.");
    const [branch, target] = await Promise.all([this.on(id), this.on(pc.parent)]);
    for (const [old, merge] of this.merges) if (merge.branch === id) await this.dropMerge(old);
    const merge = randomUUID();
    const folder = `/var/lib/cloudpc/merge-${merge}`;
    const from = container(id), to = container(pc.parent);
    const [diff, before] = await Promise.all([docker(["diff", from]), target.call<string[]>({ op: "mergedBefore", branch: id })]);
    const touched = diff.split("\n").filter((line) => SHARED.test(line)).map((line) => line.slice(2));
    const { changed, gone } = await branch.call<{ changed: string[]; gone: string[] }>({ op: "changed", paths: [...new Set([...touched, ...before])] }, 120_000);
    const paths = [...changed, ...gone];
    const [added, present] = await Promise.all([
      branch.call<string[]>({ op: "newPackages", name: id }), target.call<string[]>({ op: "installed" }),
    ]);
    const programs = added.filter((name) => !present.includes(name));
    await docker(["exec", to, "mkdir", "-p", `${folder}/base`, `${folder}/theirs`, `${folder}/debs`]);
    const pack = (...how: string[]) => ["tar", ...how, "--ignore-failed-read", "--null", "-cf", "-", "-T", "-"];
    const unpack = (place: string) => ["exec", "-i", to, "tar", "-xf", "-", "-C", `${folder}/${place}`];
    const list = (names: string[]) => names.map((name) => `${name}\0`).join("");
    const work: Promise<void>[] = [];
    if (changed.length) work.push(pipeBetween(["exec", "-i", from, ...pack("--no-recursion")], list(changed), unpack("theirs"), [0, 1]));
    if (paths.length) work.push(pipeBetween(["run", "--rm", "-i", "--network", "none", "--entrypoint", "tar", pc.image, ...pack().slice(1)], list(paths), unpack("base"), [0, 1, 2]));
    if (programs.length) {
      const collect = `cd /var/cache/apt/archives && while read -r p; do ls "$p"_*.deb 2>/dev/null; done | tar -cf - -T -`;
      work.push(pipeBetween(["exec", "-i", from, "sh", "-c", collect], programs.join("\n") + "\n", unpack("debs")));
    }
    this.merges.set(merge, { branch: id, target: pc.parent, folder, paths, programs });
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
    this.set(plan.target, { note: `Merging ${this.get(id).name}` });
    try {
      const done = plan.programs.length
        ? await target.call<{ installed: string[]; failed: string[] }>({ op: "install", packages: plan.programs, folder: `${plan.folder}/debs` }, 1_800_000)
        : { installed: [], failed: [] };
      const merged = await target.call<Pick<MergeResult, "counts" | "skipped">>(
        { op: "merge", folder: plan.folder, branch: id, paths: plan.paths, choices, label: this.get(id).name }, 300_000,
      );
      return { ...merged, ...done };
    } finally {
      this.set(plan.target, { note: "" });
      await this.dropMerge(merge);
    }
  }

  async dropMerge(merge: string) {
    const plan = this.merges.get(merge);
    this.merges.delete(merge);
    await this.live.get(plan?.target ?? "")?.agent?.call({ op: "clean", folder: plan!.folder }).catch(() => {});
  }

  async upload(id: string, path: string, source: Readable, size: string) {
    await this.on(id);
    const script = 'set -e; full=$(realpath -m -- "/home/pc/$1"); case "$full" in /home/pc/*) ;; *) exit 3;; esac; mkdir -p -- "$(dirname -- "$full")"; cat > "$full.part"; if [ -n "$2" ] && [ "$(stat -c %s -- "$full.part")" != "$2" ]; then rm -- "$full.part"; exit 4; fi; mv -- "$full.part" "$full"';
    await pipeInto(["exec", "-i", "-u", "pc", container(id), "sh", "-c", script, "sh", path, size], source);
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
    const child = start(["exec", "-i", container(id), "sh", "-c", script]);
    child.stdin.end(about);
    await Promise.all([pipeline(child.stdout, target), finished(child, [0, 1])]);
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
      this.set(id, { note: "Installing programs" });
      const result = await this.state(id).agent!.call<{ failed: string[] }>({ op: "install", packages: programs }, 1_800_000);
      this.set(id, { status: "on", note: "" });
      return { id, failed: result.failed };
    } catch (problem) {
      await this.remove(id).catch(() => {});
      throw problem instanceof SyntaxError || /cloudpc\.json|gzip|tar:/.test((problem as Error).message) ? new Error("This file was not saved by Cloud-PC.") : problem;
    }
  }
}
