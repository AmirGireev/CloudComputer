// Opens the host to the home network or, only when asked, to the internet.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import type { Sharing } from "../../shared/protocol.ts";
import { config } from "./config.ts";
import { docker, dockerEnv } from "./docker.ts";

// Two hosts on one computer must not switch off each other's link.
const TUNNEL = config.port === 4700 ? "cloudpc-tunnel" : `cloudpc-tunnel-${config.port}`;
const NOTE = join(config.data, "tunnel.pid");
const direct = existsSync(config.tunnel);
const removeContainer = () => spawnSync("docker", ["rm", "-f", TUNNEL], { windowsHide: true, stdio: "ignore", timeout: 8000, env: dockerEnv() });

function launch() {
  const tunnel = (host: string) => ["tunnel", "--no-autoupdate", "--url", `http://${host}:${config.port}`];
  const options = { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] as ["ignore", "ignore", "pipe"] };
  if (!direct) return spawn("docker", ["run", "--rm", "--name", TUNNEL, "cloudflare/cloudflared:latest", ...tunnel("host.docker.internal")], { ...options, env: dockerEnv() });
  const child = spawn(config.tunnel, tunnel("127.0.0.1"), options);
  if (child.pid) writeFileSync(NOTE, String(child.pid));
  return child;
}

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
    const child = launch();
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

  // A link that outlived its host would stay open, and versions before 1.1 ran it in Docker.
  clear() {
    if (existsSync(NOTE)) {
      spawnSync("taskkill", ["/F", "/PID", String(Number(readFileSync(NOTE, "utf8"))), "/FI", "IMAGENAME eq cloudflared.exe"], { windowsHide: true, stdio: "ignore", timeout: 8000 });
      rmSync(NOTE, { force: true });
    }
    removeContainer();
  }

  end() {
    if (!this.tunnel) return;
    if (!direct) removeContainer();
    this.tunnel.kill();
    rmSync(NOTE, { force: true });
  }

  stop() {
    const child = this.tunnel;
    this.tunnel = null;
    this.address = "";
    this.set({ internet: "off", problem: "" });
    if (!child) return;
    if (direct) {
      child.kill();
      rmSync(NOTE, { force: true });
    } else void docker(["rm", "-f", TUNNEL]).catch(() => {}).finally(() => child.kill());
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
