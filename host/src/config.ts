// Holds the settings that decide where the host listens and how much a shared PC may use.
import { cpus, totalmem } from "node:os";
import { resolve } from "node:path";

const root = process.env.CLOUDPC_ROOT ?? resolve(import.meta.dirname, "../..");
const number = (name: string, fallback: number) => Number(process.env[name]) || fallback;

export const config = {
  root,
  data: process.env.CLOUDPC_DATA ?? resolve(root, "data"),
  web: resolve(root, "web/dist"),
  image: resolve(root, "image"),
  tunnel: resolve(root, "tunnel/cloudflared.exe"),
  site: process.env.CLOUDPC_SITE ?? "https://cloudcomputer-site.vercel.app",
  port: number("CLOUDPC_PORT", 4700),
  homePort: number("CLOUDPC_HOME_PORT", 4701),
  memoryGb: number("CLOUDPC_MEMORY_GB", Math.max(2, Math.min(8, Math.floor((totalmem() / 2 ** 30) * 0.35)))),
  cpus: number("CLOUDPC_CPUS", Math.max(2, cpus().length - 2)),
  running: number("CLOUDPC_MAX_RUNNING", 4),
  addresses: { claude: process.env.CLOUDPC_CLAUDE_URL, openai: process.env.CLOUDPC_OPENAI_URL, gemini: process.env.CLOUDPC_GEMINI_URL },
  bootstrap: process.env.CLOUDPC_BOOTSTRAP ? [{ host: "127.0.0.1", port: Number(process.env.CLOUDPC_BOOTSTRAP) }] : undefined,
  uploadLimit: 9 * 2 ** 30,
};
