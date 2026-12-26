// Talks to the program that runs inside a shared PC.
import { EventEmitter } from "node:events";
import { connect, type Socket } from "node:net";

const HEAD = 6, MOST = 64 * 1024 * 1024;

export function frame(message: object) {
  const body = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(HEAD);
  head.writeUInt32BE(body.length, 0);
  return Buffer.concat([head, body]);
}

export class Splitter {
  private parts: Buffer[] = [];
  private size = 0;
  private readonly onFrame: (kind: number, screen: number, body: Buffer) => void;

  constructor(onFrame: (kind: number, screen: number, body: Buffer) => void) {
    this.onFrame = onFrame;
  }

  push(part: Buffer) {
    this.parts.push(part);
    this.size += part.length;
    if (this.size < HEAD) return;
    if (this.parts[0]!.length < HEAD) this.parts = [Buffer.concat(this.parts)];
    const need = HEAD + this.parts[0]!.readUInt32BE(0);
    if (need > MOST) throw new Error("the PC sent too much at once");
    if (this.size < need) return;
    let all = this.parts.length > 1 ? Buffer.concat(this.parts) : this.parts[0]!;
    while (all.length >= HEAD) {
      const end = HEAD + all.readUInt32BE(0);
      if (all.length < end) break;
      this.onFrame(all[4]!, all[5]!, all.subarray(HEAD, end));
      all = all.subarray(end);
    }
    this.parts = all.length ? [all] : [];
    this.size = all.length;
  }
}

// People have full rights inside a PC, so what comes out of it may be anything and must not stop the host.
function listen(socket: Socket, onFrame: (kind: number, screen: number, body: Buffer) => void) {
  const splitter = new Splitter(onFrame);
  socket.on("data", (part: Buffer) => {
    try {
      splitter.push(part);
    } catch (problem) {
      console.error("a PC sent something unreadable:", (problem as Error).message);
      socket.destroy();
    }
  });
  socket.on("error", () => {});
}

interface AgentEvents {
  message: [Record<string, any>];
  media: [number, number, Buffer];
  closed: [];
}

export class Agent extends EventEmitter<AgentEvents> {
  version = 0;
  private waiting = new Map<number, { done: (value: any) => void; fail: (e: Error) => void }>();
  private next = 1;
  private readonly socket: Socket;
  private readonly token: string;

  private constructor(socket: Socket, token: string) {
    super();
    this.token = token;
    this.socket = socket;
    listen(socket, (kind, screen, body) => {
      if (kind !== 0) return void this.emit("media", kind, screen, body);
      const message = JSON.parse(body.toString());
      if (message.op !== "reply") return void this.emit("message", message);
      const call = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.error !== undefined) call?.fail(new Error(message.error));
      else call?.done(message.result);
    });
    socket.setNoDelay(true);
    socket.on("close", () => {
      for (const call of this.waiting.values()) call.fail(new Error("the PC stopped answering"));
      this.waiting.clear();
      this.emit("closed");
    });
  }

  static async open(port: number, token: string, timeout: number) {
    const end = Date.now() + timeout;
    for (;;) {
      try {
        return await Agent.attempt(port, token);
      } catch (problem) {
        if (Date.now() > end) throw problem;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }

  private static attempt(port: number, token: string) {
    return new Promise<Agent>((done, fail) => {
      const socket = connect(port, "127.0.0.1");
      const agent = new Agent(socket, token);
      const timer = setTimeout(() => socket.destroy(), 4000);
      socket.on("connect", () => socket.write(frame({ token })));
      agent.once("closed", () => {
        clearTimeout(timer);
        fail(new Error("the PC did not start in time"));
      });
      agent.once("message", (message) => {
        clearTimeout(timer);
        agent.version = message.version ?? 0;
        if (message.op === "ready") done(agent);
        else socket.destroy();
      });
    });
  }

  send(message: object) {
    this.socket.write(frame(message));
  }

  call<T = unknown>(message: object, timeout = 30_000) {
    if (this.socket.destroyed) return Promise.reject(new Error("the PC stopped answering"));
    const id = this.next++;
    return new Promise<T>((done, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        fail(new Error("the PC took too long to answer"));
      }, timeout);
      this.waiting.set(id, {
        done: (value) => (clearTimeout(timer), done(value)),
        fail: (e) => (clearTimeout(timer), fail(e)),
      });
      this.send({ ...message, id });
    });
  }

  // Uses a connection of its own, because a large file would hold up the picture.
  unpack(folder: string) {
    const socket = connect({ port: this.socket.remotePort!, host: "127.0.0.1", allowHalfOpen: true });
    const done = new Promise<void>((done, fail) => {
      listen(socket, (_kind, _screen, body) => {
        const { error } = JSON.parse(body.toString());
        error ? fail(new Error(error)) : done();
      });
      socket.on("close", () => fail(new Error("The upload was interrupted.")));
    });
    done.catch(() => {});
    socket.write(frame({ token: this.token, unpack: folder }));
    return { socket, done };
  }

  close() {
    this.socket.destroy();
  }
}
