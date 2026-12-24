// Checks Docker, builds the Linux image once and keeps guests away from the home network.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { Setup } from "../../shared/protocol.ts";
import { config } from "./config.ts";
import { docker, finished, start } from "./docker.ts";

export const NETWORK = "cloudpc";
const PRIVATE_NETWORKS = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "100.64.0.0/10"];

function imageTag() {
  const sum = createHash("sha256");
  const walk = (folder: string) => {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      const inside = relative(config.image, path).replaceAll("\\", "/");
      if (inside === "agent" || inside === "test") continue;
      if (statSync(path).isDirectory()) walk(path);
      else sum.update(inside).update(readFileSync(path, "utf8").replaceAll("\r\n", "\n"));
    }
  };
  walk(config.image);
  return `cloudpc/pc:${sum.digest("hex").slice(0, 12)}`;
}

export class SetupState {
  readonly image = imageTag();
  state: Setup = { docker: "checking", image: "missing", progress: 0, step: "" };
  onChange = () => {};
  private building = false;

  async check() {
    try {
      await docker(["version", "--format", "{{.Server.Version}}"]);
      this.set({ docker: "ready" });
    } catch (problem) {
      this.set({ docker: /ENOENT/.test((problem as Error).message) ? "missing" : "off" });
      return;
    }
    if (this.building) return;
    try {
      await docker(["image", "inspect", this.image, "--format", "ok"]);
      this.set({ image: "ready", progress: 1, step: "" });
    } catch {
      if (this.state.image !== "failed") this.set({ image: "missing" });
    }
  }

  async build() {
    if (this.building || this.state.docker !== "ready") return;
    this.building = true;
    this.set({ image: "building", progress: 0, step: "Downloading Linux" });
    let total = 0, seen = 0;
    const child = start(["build", "--progress=plain", "-t", this.image, config.image]);
    child.stdin.end();
    child.stdout.resume();
    child.stderr.on("data", (part: Buffer) => {
      const text = part.toString();
      total = Number(/(\d+) newly installed/.exec(text)?.[1]) || total;
      const unpacked = text.match(/ Unpacking /g)?.length ?? 0;
      const ready = text.match(/ Setting up /g)?.length ?? 0;
      seen += unpacked + ready;
      if (total && seen) this.set({ progress: Math.min(0.9, (seen / total / 2) * 0.9), step: ready ? "Setting up programs" : "Unpacking programs" });
      if (/exporting layers/.test(text)) this.set({ progress: 0.93, step: "Saving" });
    });
    try {
      await finished(child);
      this.set({ image: "ready", progress: 1, step: "" });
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
