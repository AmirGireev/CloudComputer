// Holds the settings that decide where the host listens and how much a shared PC may use.
import { cpus, totalmem } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const number = (name: string, fallback: number) => Number(process.env[name]) || fallback;

export const config = {
  root,
  data: process.env.CLOUDPC_DATA ?? resolve(root, "data"),
  web: resolve(root, "web/dist"),
  image: resolve(root, "image"),
  port: number("CLOUDPC_PORT", 4700),
  homePort: number("CLOUDPC_HOME_PORT", 4701),
  memoryGb: number("CLOUDPC_MEMORY_GB", Math.max(2, Math.min(6, Math.floor(totalmem() / 2 ** 30 / 4)))),
  cpus: number("CLOUDPC_CPUS", Math.max(2, cpus().length - 2)),
  maxRunning: number("CLOUDPC_MAX_RUNNING", 4),
  uploadLimit: 4 * 2 ** 30,
};
