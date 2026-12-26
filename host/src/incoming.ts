// Passes files that arrive for a PC as one packed stream, cut into pieces, on to the program inside it.
import { once } from "node:events";
import type { Readable } from "node:stream";
import type { Pcs } from "./pcs.ts";

const PATIENCE = 60_000;

interface Job {
  pc: string;
  got: number;
  total: number;
  socket: NodeJS.WritableStream & { destroy(): void };
  done: Promise<void>;
  timer?: NodeJS.Timeout;
}

export interface Piece {
  folder: string;
  at: number;
  total: number;
}

export class Incoming {
  private jobs = new Map<string, Job>();
  private readonly pcs: Pcs;

  constructor(pcs: Pcs) {
    this.pcs = pcs;
  }

  async take(name: string, pc: string, { folder, at, total }: Piece, source: Readable) {
    const agent = await this.pcs.on(pc);
    if (at === 0 && !this.jobs.has(name)) this.jobs.set(name, { pc, got: 0, total, ...agent.unpack(folder) });
    const job = this.jobs.get(name);
    if (!job || job.pc !== pc || job.got !== at) throw new Error("The upload was interrupted. Start it again.");
    clearTimeout(job.timer);
    try {
      for await (const part of source) {
        job.got += part.length;
        if (job.got > job.total) throw new Error("The upload does not match its size.");
        if (!job.socket.write(part)) await Promise.race([once(job.socket, "drain"), job.done]);
      }
      if (job.got < job.total) return void (job.timer = setTimeout(() => this.drop(name), PATIENCE));
      job.socket.end();
      await job.done;
      this.jobs.delete(name);
    } catch (problem) {
      this.drop(name);
      throw problem;
    }
  }

  drop(name: string) {
    const job = this.jobs.get(name);
    this.jobs.delete(name);
    clearTimeout(job?.timer);
    job?.socket.destroy();
  }
}
