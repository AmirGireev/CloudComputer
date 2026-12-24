// Starts Cloud-PC on this computer and opens the host page.
import { spawn } from "node:child_process";
import { config } from "./config.ts";
import { createHost } from "./server.ts";

const host = createHost();
const link = `http://localhost:${config.port}/host?key=${host.store.state.hostKey}`;

host.server.on("error", (problem: NodeJS.ErrnoException) => {
  console.error(problem.code === "EADDRINUSE" ? `Port ${config.port} is already in use. Is Cloud-PC already running?` : problem.message);
  process.exit(1);
});
host.server.listen(config.port, "127.0.0.1", async () => {
  console.log(`Cloud-PC is running.\nOpen this link on this computer, it makes you the host:\n${link}`);
  if (process.env.CLOUDPC_OPEN !== "0") {
    const [command, ...args] = process.platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler", link] : process.platform === "darwin" ? ["open", link] : ["xdg-open", link];
    spawn(command!, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  }
  host.share.clear();
  await host.setup.check();
  if (host.setup.state.docker === "ready") await host.pcs.recover().catch((problem) => console.error(problem.message));
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    if (host.share.state.internet !== "off") host.share.clear();
    process.exit(0);
  });
}
