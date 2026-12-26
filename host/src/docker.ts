// Runs Docker commands without a shell and reports their errors in plain text.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

export class DockerError extends Error {}

const FOLDERS = [[process.env.ProgramFiles, "Docker/Docker"], [process.env.LOCALAPPDATA, "Programs/DockerDesktop"]].flatMap(([base, name]) => (base ? [join(base, name!)] : []));

export const dockerFolder = () => (process.platform === "win32" ? FOLDERS.find((folder) => existsSync(join(folder, "Docker Desktop.exe"))) : undefined);

export function dockerEnv() {
  const folder = dockerFolder();
  if (!folder) return process.env;
  const name = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
  return { ...process.env, [name]: `${process.env[name] ?? ""}${delimiter}${join(folder, "resources/bin")}` };
}

export const start = (args: string[]) => spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: dockerEnv() });

export function finished(child: ReturnType<typeof start>, allowed = [0]) {
  let problem = "";
  child.stderr.on("data", (part) => (problem = (problem + part).slice(-4000)));
  return new Promise<void>((done, fail) => {
    child.on("error", (e) => fail(new DockerError(e.message)));
    child.on("close", (code) => (allowed.includes(code ?? -1) ? done() : fail(new DockerError(problem.trim() || `docker ended with ${code}`))));
  });
}

export async function docker(args: string[], input?: string) {
  const child = start(args);
  const parts: Buffer[] = [];
  child.stdout.on("data", (part) => parts.push(part));
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  await finished(child);
  return Buffer.concat(parts).toString();
}

export async function pipeInto(args: string[], source: Readable) {
  const child = start(args);
  child.stdout.resume();
  await Promise.all([pipeline(source, child.stdin), finished(child)]);
}

export async function pipeOut(args: string[], target: Writable, input?: string, allowed = [0]) {
  const child = start(args);
  child.stdin.end(input);
  await Promise.all([pipeline(child.stdout, target), finished(child, allowed)]);
}

export async function pipeBetween(from: string[], input: string, to: string[], allowed = [0]) {
  const source = start(from);
  const target = start(to);
  source.stdin.on("error", () => {});
  source.stdin.end(input);
  target.stdout.resume();
  await Promise.all([finished(source, allowed), pipeline(source.stdout, target.stdin).catch(() => {}), finished(target)]);
}
