// Downloads the program of Cloudflare that opens the internet link, so the Windows app does not need Docker for it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const VERSION = "2026.12.2", SUM = "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264";
const folder = resolve(import.meta.dirname, "../tunnel"), file = join(folder, "cloudflared.exe");
const sum = (data) => createHash("sha256").update(data).digest("hex");
const get = async (url) => {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  return Buffer.from(await answer.arrayBuffer());
};

if (!existsSync(file) || sum(readFileSync(file)) !== SUM) {
  const program = await get(`https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/cloudflared-windows-amd64.exe`);
  if (sum(program) !== SUM) throw new Error("The downloaded cloudflared is not the expected file.");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "LICENSE"), await get(`https://raw.githubusercontent.com/cloudflare/cloudflared/${VERSION}/LICENSE`));
  writeFileSync(file, program);
}
