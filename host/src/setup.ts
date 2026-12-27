// Checks Docker, builds the Linux image once and keeps guests away from the home network.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { Card, Setup } from "../../shared/protocol.ts";
import { config } from "./config.ts";
import { docker, dockerFolder, finished, start } from "./docker.ts";

export const NETWORK = "cloudpc";
const CARD = ["--device", "/dev/dxg", "-v", "/usr/lib/wsl:/usr/lib/wsl:ro"];
const NVIDIA = ["--gpus", "all", "-e", "NVIDIA_DRIVER_CAPABILITIES=all"];
const WAKE_TIME = 300_000;
const PRIVATE_NETWORKS = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "100.64.0.0/10"];

function imageTag() {
  const sum = createHash("sha256");
  const walk = (folder: string) => {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      const inside = relative(config.image, path).replaceAll("\\", "/");
      if (inside === "test" || (/^agent\/./.test(inside) && inside !== "agent/programs.py")) continue;
      if (statSync(path).isDirectory()) walk(path);
      else sum.update(inside).update(readFileSync(path, "utf8").replaceAll("\r\n", "\n"));
    }
  };
  walk(config.image);
  return `cloudpc/pc:${sum.digest("hex").slice(0, 12)}`;
}

export class SetupState {
  readonly image = imageTag();
  state: Setup;
  onChange = () => {};
  most = { memoryGb: 0, cpus: 0 };
  card: Card = { name: "", picture: false };
  private cardArguments: string[] = [];
  private looking: Promise<void> | null = null;
  private checking: Promise<void> | null = null;
  private building = false;
  private wokenAt = 0;
  private ended = false;

  // Docker needs a moment to answer, so the page starts with what was true the last time.
  constructor(known?: string) {
    this.state = { docker: "checking", image: known === this.image ? "ready" : "missing", progress: 0, step: "" };
  }

  check() {
    return (this.checking ??= this.ask().finally(() => (this.checking = null)));
  }

  private async ask() {
    try {
      await docker(["version", "--format", "{{.Server.Version}}"]);
    } catch (problem) {
      const missing = /ENOENT/.test((problem as Error).message);
      this.set({ docker: missing ? "missing" : Date.now() - this.wokenAt < WAKE_TIME ? "starting" : "off" });
      return;
    }
    const found = await docker(["image", "inspect", this.image, "--format", "ok"]).then(() => true, () => false);
    if (this.building) this.set({ docker: "ready" });
    else if (found) this.set({ docker: "ready", image: "ready", progress: 1, step: "" });
    else this.set({ docker: "ready", image: this.state.image === "failed" ? "failed" : "missing" });
    if (this.state.image === "ready") this.lookForCard();
    if (!this.most.cpus) {
      const [memory, cpus] = (await docker(["info", "--format", "{{.MemTotal}} {{.NCPU}}"]).catch(() => "")).split(" ").map(Number);
      if (memory && cpus) this.most = { memoryGb: Math.max(2, Math.floor(memory / 2 ** 30)), cpus };
      this.onChange();
    }
  }

  private lookForCard() {
    if (process.platform === "win32") this.looking ??= this.findCard();
  }

  async cardOptions() {
    await this.looking;
    return this.cardArguments;
  }

  private async findCard() {
    for (const args of [[...NVIDIA, ...CARD], CARD]) {
      const look = ["run", "--rm", "--network", "none", ...args, "--mount", `type=bind,source=${config.image}/agent,target=/opt/cloudpc/agent,readonly`, "-e", "PYTHONDONTWRITEBYTECODE=1", "--entrypoint", "python3", this.image, "/opt/cloudpc/agent/card.py", "found"];
      const text = await docker(look).catch(() => "");
      if (!text.startsWith("{")) continue;
      const card = JSON.parse(text) as Card;
      if (!card.name) continue;
      this.card = card;
      this.cardArguments = args;
      return this.onChange();
    }
  }

  wake() {
    const folder = dockerFolder();
    if (!folder || this.state.docker === "ready") return;
    this.wokenAt = Date.now();
    spawn(join(folder, "Docker Desktop.exe"), [], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
    this.set({ docker: "starting" });
  }

  // Work in the background may open Docker once, so closing it by hand stays possible.
  async need(waiting: () => void, background = false) {
    await this.check();
    if (this.state.docker === "off" && !(background && this.wokenAt)) this.wake();
    if (this.state.docker === "starting") waiting();
    while (this.state.docker === "starting" && !this.ended) {
      await new Promise((done) => setTimeout(done, 1500));
      await this.check();
    }
    if (this.state.docker === "missing") throw new Error("Linux PCs need Docker Desktop. The start page shows where to get it.");
    if (this.state.docker !== "ready") throw new Error("Docker is not running. Open Docker Desktop and see whether it asks something.");
  }

  end() {
    this.ended = true;
  }

  async build() {
    if (this.building || this.state.docker !== "ready") return;
    this.building = true;
    this.set({ image: "building", progress: 0, step: "Downloading Linux" });
    let total = 0, seen = 0, round = 0, cached = false;
    const child = start(["build", "--progress=plain", "-t", this.image, config.image]);
    child.stdin.end();
    child.stdout.resume();
    child.stderr.on("data", (part: Buffer) => {
      const text = part.toString();
      cached ||= round === 0 && /CACHED/.test(text);
      const more = Number(/(\d+) newly installed/.exec(text)?.[1]);
      if (more) [total, seen, round] = [more, 0, round + 1];
      if (/Downloading [a-z]+craft/.test(text)) this.set({ step: "Downloading programs" });
      const unpacked = text.match(/ Unpacking /g)?.length ?? 0;
      const ready = text.match(/ Setting up /g)?.length ?? 0;
      seen += unpacked + ready;
      const share = Math.min(1, seen / total / 2);
      if (total && seen) this.set({ progress: 0.9 * (cached ? share : round === 1 ? share * 0.6 : 0.6 + share * 0.4), step: ready ? "Setting up programs" : "Unpacking programs" });
      if (/exporting layers/.test(text)) this.set({ progress: 0.93, step: "Saving" });
    });
    try {
      await finished(child);
      this.set({ image: "ready", progress: 1, step: "" });
      this.lookForCard();
    } catch (problem) {
      this.set({ image: "failed", step: (problem as Error).message.split("\n").slice(-6).join("\n") });
    } finally {
      this.building = false;
    }
  }

  private set(change: Partial<Setup>) {
    this.state = { ...this.state, ...change };
    this.onChange();
  }
}

export async function protectNetwork(image: string) {
  const existing = await docker(["network", "ls", "--filter", `name=^${NETWORK}$`, "--format", "{{.Name}}"]);
  if (!existing.trim()) await docker(["network", "create", NETWORK, "--opt", "com.docker.network.bridge.enable_icc=false"]);
  const subnet = (await docker(["network", "inspect", NETWORK, "--format", "{{(index .IPAM.Config 0).Subnet}}"])).trim();
  if (!/^[\d.]+\/\d+$/.test(subnet)) throw new Error("could not read the network of the shared PCs");
  const rules = [
    ...PRIVATE_NETWORKS.map((target) => `DOCKER-USER -s ${subnet} -d ${target} -m conntrack --ctstate NEW -j REJECT`),
    `INPUT -s ${subnet} -m conntrack --ctstate NEW -j REJECT`,
  ];
  const script = rules.map((rule) => `iptables -C ${rule} 2>/dev/null || iptables -I ${rule}`).join(" && ");
  await docker(["run", "--rm", "--privileged", "--network", "host", "--entrypoint", "sh", image, "-c", script]);
}
