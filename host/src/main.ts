// Starts Cloud-PC on this computer and opens the host page.
import { spawn } from "node:child_process";
import { config } from "./config.ts";
import { createHost } from "./server.ts";

interface AppWindow {
  postMessage(message: object): void;
  on(event: "message", listener: (event: { data: unknown }) => void): void;
}

const app = (process as { parentPort?: AppWindow }).parentPort;
const host = createHost(undefined, !!app);
const reopen = host.store.settings.autostart && host.store.state.homeOpen;
const link = `http://localhost:${config.port}/host?key=${host.store.state.hostKey}`;

host.server.on("error", (problem: NodeJS.ErrnoException) => {
  const text = problem.code === "EADDRINUSE" ? `Port ${config.port} is already in use. Is Cloud-PC already running?` : problem.message;
  if (app) return app.postMessage({ t: "failed", text });
  console.error(text);
  process.exit(1);
});
host.server.listen(config.port, "127.0.0.1", async () => {
  console.log(`Cloud-PC is running.\nOpen this link on this computer, it makes you the host:\n${link}`);
  if (app) app.postMessage({ t: "ready", link });
  else if (process.env.CLOUDPC_OPEN !== "0") {
    const [command, ...args] = process.platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler", link] : process.platform === "darwin" ? ["open", link] : ["xdg-open", link];
    spawn(command!, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  }
  host.share.clear();
  if (reopen) await host.share.setHome(true).catch(() => {});
  await host.setup.check();
  const pcs = Object.values(host.store.state.pcs);
  if (app && host.setup.state.docker === "off" && (!pcs.length || pcs.some((pc) => !pc.own))) host.setup.wake();
  if (host.setup.state.docker === "ready") await host.pcs.recover().catch((problem) => console.error(problem.message));
  host.twins.start();
});

if (app) {
  let last = "";
  setInterval(() => {
    const status = { t: "status", running: host.pcs.running().length, shared: host.share.state.home || host.share.state.internet !== "off", autostart: host.store.settings.autostart };
    if (JSON.stringify(status) !== last) app.postMessage(status);
    last = JSON.stringify(status);
  }, 1000).unref();
  app.on("message", async ({ data }) => {
    if (data !== "quit") return;
    host.share.end();
    await Promise.allSettled(host.pcs.running().map((id) => host.pcs.off(id)));
    await host.pcs.restAll();
    await host.peers.tell();
    app.postMessage({ t: "done" });
  });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    host.share.end();
    process.exit(0);
  });
}
