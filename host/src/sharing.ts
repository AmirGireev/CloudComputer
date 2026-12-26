// Opens the host to the home network or, only when asked, to the internet.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { networkInterfaces } from "node:os";
import type { Sharing } from "../../shared/protocol.ts";
import { config } from "./config.ts";
import { docker, dockerEnv } from "./docker.ts";

// Two hosts on one computer must not switch off each other's link.
const TUNNEL = config.port === 4700 ? "cloudpc-tunnel" : `cloudpc-tunnel-${config.port}`;

export class ShareState {
  state: Sharing = { home: false, internet: "off", problem: "" };
  onChange = () => {};
  private home: Server | null = null;
  private tunnel: ChildProcess | null = null;
  address = "";
  private readonly wire: (server: Server) => void;

  constructor(wire: (server: Server) => void) {
    this.wire = wire;
  }

  link(token: string, kind: "join" | "give" = "join") {
    const base = this.address || (this.state.home ? `http://${homeAddress()}:${config.homePort}` : `http://localhost:${config.port}`);
    return `${base}/${kind}/${token}`;
  }

  async setHome(on: boolean) {
    if (on === this.state.home) return;
    if (on) {
      if (!homeAddress()) throw new Error("This computer is not connected to a home network.");
      const server = createServer();
      this.wire(server);
      await new Promise<void>((done, fail) => server.once("error", fail).listen(config.homePort, "0.0.0.0", done));
      this.home = server;
    } else {
      this.home?.close();
      this.home?.closeAllConnections();
      this.home = null;
    }
    this.set({ home: on });
  }

  setInternet(on: boolean) {
    if (!on) return this.stop();
    if (this.tunnel) return;
    this.set({ internet: "starting", problem: "" });
    const args = ["run", "--rm", "--name", TUNNEL, "cloudflare/cloudflared:latest", "tunnel", "--no-autoupdate", "--url", `http://host.docker.internal:${config.port}`];
    const child = spawn("docker", args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env: dockerEnv() });
    this.tunnel = child;
    let tail = "";
    child.stderr.on("data", (part: Buffer) => {
      tail = (tail + part).slice(-3000);
      const found = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(tail);
      if (found && !this.address) {
        this.address = found[0];
        this.set({ internet: "on" });
      }
    });
    child.on("error", () => {});
    child.on("close", () => {
      if (this.tunnel !== child) return;
      this.tunnel = null;
      this.address = "";
      this.set({ internet: "off", problem: "The internet link stopped. Turn it on again to get a new one." });
    });
  }

  clear() {
    spawnSync("docker", ["rm", "-f", TUNNEL], { windowsHide: true, stdio: "ignore", timeout: 8000, env: dockerEnv() });
  }

  stop() {
    const child = this.tunnel;
    this.tunnel = null;
    this.address = "";
    this.set({ internet: "off", problem: "" });
    if (child) void docker(["rm", "-f", TUNNEL]).catch(() => {}).finally(() => child.kill());
  }

  private set(change: Partial<Sharing>) {
    this.state = { ...this.state, ...change };
    this.onChange();
  }
}

function homeAddress() {
  const all = Object.entries(networkInterfaces()).filter(([name]) => !/vEthernet|WSL|Docker|VMware|VirtualBox|Loopback/i.test(name));
  const found = all.flatMap(([, list]) => list ?? []).filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."));
  return (found.find((a) => a.address.startsWith("192.168.")) ?? found[0])?.address ?? "";
}
