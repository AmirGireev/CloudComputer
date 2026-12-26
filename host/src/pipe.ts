// Runs many separate streams over one connection so a large file never blocks the picture.
import { Duplex } from "node:stream";

const HEAD = 9, PIECE = 32 * 1024, WINDOW = 1024 * 1024, MOST = 64 * 1024 * 1024;
const OPEN = 0, DATA = 1, END = 2, STOP = 3, MORE = 4;

export class Channel extends Duplex {
  readonly about: any;
  readonly urgent: boolean;
  private waiting: { data: Buffer; done: (problem?: Error | null) => void } | null = null;
  private room = WINDOW;
  private taken = 0;
  private readonly line: Pipe;
  private readonly number: number;

  constructor(pipe: Pipe, number: number, about: any) {
    super({ allowHalfOpen: true, emitClose: true });
    this.line = pipe;
    this.number = number;
    this.about = about;
    this.urgent = about?.op !== "files";
    this.on("error", () => {});
  }

  _write(data: Buffer | string, encoding: BufferEncoding, done: (problem?: Error | null) => void) {
    this.waiting = { data: Buffer.isBuffer(data) ? data : Buffer.from(data, encoding), done };
    this.line.pump();
  }

  _final(done: () => void) {
    this.line.send(this.number, END);
    done();
  }

  _read() {
    if (!this.taken) return;
    const size = Buffer.alloc(4);
    size.writeUInt32BE(this.taken);
    this.taken = 0;
    this.line.send(this.number, MORE, size);
  }

  _destroy(problem: Error | null, done: (problem: Error | null) => void) {
    this.waiting?.done(problem ?? new Error("closed"));
    this.waiting = null;
    this.line.forget(this.number, !(this.readableEnded && this.writableFinished));
    done(problem);
  }

  get ready() {
    return this.waiting !== null && this.room > 0;
  }

  next() {
    const { data, done } = this.waiting!, size = Math.min(data.length, PIECE, this.room);
    this.room -= size;
    if (size === data.length) {
      this.waiting = null;
      queueMicrotask(done);
    } else this.waiting = { data: data.subarray(size), done };
    return data.subarray(0, size);
  }

  arrive(kind: number, body: Buffer) {
    if (kind === DATA) {
      this.taken += body.length;
      if (this.push(body)) this._read();
    } else if (kind === END) this.push(null);
    else if (kind === MORE) {
      this.room += body.readUInt32BE(0);
      this.line.pump();
    } else this.destroy();
  }
}

export class Pipe {
  onChannel = (_channel: Channel) => {};
  private channels = new Map<number, Channel>();
  private next: number;
  private kept: Buffer[] = [];
  private size = 0;
  private blocked = false;
  private readonly raw: Duplex;

  constructor(raw: Duplex, first: boolean) {
    this.raw = raw;
    this.next = first ? 1 : 2;
    raw.on("data", (part: Buffer) => this.read(part));
    raw.on("drain", () => {
      this.blocked = false;
      this.pump();
    });
    raw.on("error", () => {});
    raw.on("close", () => {
      for (const channel of [...this.channels.values()]) channel.destroy(new Error("The connection to the other computer broke off."));
    });
  }

  open(about: object) {
    const number = this.next;
    this.next += 2;
    const channel = new Channel(this, number, about);
    this.channels.set(number, channel);
    this.send(number, OPEN, Buffer.from(JSON.stringify(about)));
    if (this.raw.destroyed) channel.destroy(new Error("The other computer cannot be reached."));
    return channel;
  }

  send(number: number, kind: number, body: Buffer = Buffer.alloc(0)) {
    if (this.raw.destroyed) return;
    const head = Buffer.alloc(HEAD);
    head.writeUInt32BE(number, 0);
    head[4] = kind;
    head.writeUInt32BE(body.length, 5);
    if (!this.raw.write(Buffer.concat([head, body]))) this.blocked = true;
  }

  pump() {
    while (!this.blocked) {
      const ready = [...this.channels].filter(([, channel]) => channel.ready);
      const [number, channel] = ready.find(([, channel]) => channel.urgent) ?? ready[0] ?? [];
      if (!channel) return;
      this.send(number!, DATA, channel.next());
      this.channels.delete(number!);
      this.channels.set(number!, channel);
    }
  }

  forget(number: number, tell: boolean) {
    if (this.channels.delete(number) && tell) this.send(number, STOP);
  }

  private read(part: Buffer) {
    this.kept.push(part);
    this.size += part.length;
    for (;;) {
      if (this.size < HEAD) return;
      if (this.kept[0]!.length < HEAD) this.kept = [Buffer.concat(this.kept)];
      const length = this.kept[0]!.readUInt32BE(5);
      if (length > MOST) return void this.raw.destroy();
      if (this.size < HEAD + length) return;
      if (this.kept.length > 1) this.kept = [Buffer.concat(this.kept)];
      const all = this.kept[0]!, number = all.readUInt32BE(0), kind = all[4]!, body = all.subarray(HEAD, HEAD + length);
      this.kept = [all.subarray(HEAD + length)];
      this.size -= HEAD + length;
      if (kind !== OPEN) this.channels.get(number)?.arrive(kind, body);
      else if (!this.channels.has(number) && number % 2 !== this.next % 2) {
        try {
          const channel = new Channel(this, number, JSON.parse(body.toString()));
          this.channels.set(number, channel);
          this.onChannel(channel);
        } catch {
          this.send(number, STOP);
        }
      }
    }
  }
}
