// Tests the connection between two computers on a private practice network without Docker.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { duplexPair } from "node:stream";
import { createWebSocketStream, WebSocketServer } from "ws";
import { Peers, type Note } from "../src/peers.ts";
import { Pipe, type Channel } from "../src/pipe.ts";

const createTestnet = createRequire(import.meta.url)("hyperdht/testnet");
let net: any;
const open: Peers[] = [];
before(async () => (net = await createTestnet(4)));
after(async () => {
  await Promise.all(open.map((peers) => peers.stop()));
  await net.destroy();
  setImmediate(() => process.exit());
});
const peer = () => {
  const seed = randomBytes(32).toString("hex"), peers = new Peers(() => seed, net.bootstrap);
  open.push(peers);
  return peers;
};
const until = async (what: string, check: () => unknown) => {
  for (let i = 0; i < 300; i++, await new Promise((r) => setTimeout(r, 20))) if (check()) return;
  assert.fail(what);
};
const all = async (channel: Channel) => {
  const parts: Buffer[] = [];
  for await (const part of channel.iterator({ destroyOnReturn: false })) parts.push(part);
  return Buffer.concat(parts);
};

test("streams stay whole and a large file does not block a small one", async () => {
  const [left, right] = duplexPair();
  const a = new Pipe(left, true), b = new Pipe(right, false), big = randomBytes(6_000_000);
  const done: string[] = [];
  b.onChannel = async (channel) => {
    const got = await all(channel);
    channel.end(createHash("sha1").update(got).digest("hex"));
  };
  const send = async (op: string, data: Buffer) => {
    const channel = a.open({ op });
    channel.end(data);
    assert.equal((await all(channel)).toString(), createHash("sha1").update(data).digest("hex"));
    done.push(op);
  };
  const files = send("files", big);
  await send("web", randomBytes(3000));
  await files;
  assert.deepEqual(done, ["web", "files"]);
});

test("a stream waits when nobody reads and ends when the connection breaks", async () => {
  const [left, right] = duplexPair();
  const a = new Pipe(left, true), b = new Pipe(right, false);
  let there: Channel | undefined;
  b.onChannel = (channel) => (there = channel);
  const channel = a.open({ op: "web" });
  let sent = 0;
  const push = () => {
    while (sent < 50e6) {
      sent += 100_000;
      if (!channel.write(Buffer.alloc(100_000))) return void channel.once("drain", push);
    }
  };
  push();
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(sent < 4e6, String(sent));
  left.destroy();
  right.destroy();
  await until("both ends to close", () => channel.destroyed && there!.destroyed);
});

test("friends find each other, strangers stay out", async () => {
  const [ann, ben, eve] = [peer(), peer(), peer()];
  const twin = randomBytes(32).toString("hex"), [a, b] = [await ann.key(), await ben.key()];
  ann.friends = () => [{ key: b, twin }];
  ben.friends = () => [{ key: a, twin }];
  ann.onChannel = (key, channel) => channel.end(JSON.stringify(key === b && channel.about.op === "hi" ? { hello: "Ben" } : { error: "who?" }));
  ann.look();
  ben.look();
  await until("the connection", () => ann.online(b) && ben.online(a));
  assert.deepEqual(await ben.ask(a, { op: "hi" }), { hello: "Ben" });
  await assert.rejects(ben.ask(a, { op: "no" }), /who/);
  assert.equal(await eve.reach({ key: a, twin }), false);
  await ann.stop();
  await until("the lost connection", () => !ben.online(a));
});

test("notes tell friends the last state while the computer is off, and nobody else", async () => {
  const [ann, ben] = [peer(), peer()], twin = randomBytes(32).toString("hex"), key = await ann.key();
  const note: Note = { address: "", book: "b1", top: 7, on: false };
  ann.notes = () => [{ twin, note }];
  await ann.tell();
  await ann.stop();
  assert.deepEqual(await ben.read({ key, twin }), note);
  assert.equal(await ben.read({ key, twin: randomBytes(32).toString("hex") }), null);
});

test("the internet link carries the same connection when the direct way fails", async () => {
  const [ann, ben, eve] = [peer(), peer(), peer()], twin = randomBytes(32).toString("hex"), [a, b] = [await ann.key(), await ben.key()];
  await eve.key();
  const server = createServer(), sockets = new WebSocketServer({ server });
  sockets.on("connection", (ws) => void ann.wrap(createWebSocketStream(ws), false));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ann.notes = () => [{ twin, note: { address, book: "", top: 0, on: false } }];
  ann.friends = () => [{ key: b, twin }];
  ann.onChannel = (_key, channel) => channel.end("{\"ok\":true}");
  await ann.tell();
  assert.equal(await ben.reach({ key: a, twin }, false), true);
  assert.deepEqual(await ben.ask(a, { op: "x" }), { ok: true });
  assert.equal(await eve.reach({ key: a, twin }, false).then(() => eve.ask(a, { op: "x" }, 2000)).catch(() => "out"), "out");
  server.close();
  server.closeAllConnections();
});
