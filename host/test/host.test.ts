// Tests the parts of the host that work without Docker: people, invitations and message framing.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Agent, frame, Splitter } from "../src/agent.ts";
import { cleanName } from "../src/pcs.ts";
import { createHost } from "../src/server.ts";
import { Store, type StoredPc } from "../src/store.ts";

const folder = mkdtempSync(join(tmpdir(), "cloudpc-unit-"));
const pc = (id: string, root = id, parent: string | null = null): StoredPc => ({ id, name: id, root, parent, image: "x", token: "t", invite: parent ? "" : `invite-${id}`, createdBy: "none", createdAt: 1 });
const store = new Store(folder);
store.state.pcs = { one: pc("one"), two: pc("two"), copy: pc("copy", "one", "one") };
const host = createHost(store);
let base = "";

before(async () => {
  await new Promise<void>((done) => host.server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
});
after(() => {
  host.server.close();
  rmSync(folder, { recursive: true, force: true });
  setImmediate(() => process.exit());
});

const call = (method: string, path: string, cookie = "", body?: object, extra = {}) =>
  fetch(base + path, { method, redirect: "manual", headers: { cookie, "Content-Type": "application/json", ...extra }, body: body && JSON.stringify(body) });
const cookieOf = (response: Response) => response.headers.get("set-cookie")!.split(";")[0]!;

test("people and PCs survive a restart", () => {
  const { person, cookie } = store.addPerson("Ann", false, "one");
  const again = new Store(folder);
  assert.equal(again.personFrom(cookie)?.name, "Ann");
  assert.equal(again.personFrom(`${person.id}.wrong`), null);
  assert.equal(again.personFrom("__proto__.x"), null);
  assert.equal(JSON.stringify(again.state).includes(cookie.split(".")[1]!), false);
});

test("a guest may use the invited PC and its branches only", () => {
  const { person } = store.addPerson("Guest", false, "one");
  assert.equal(store.canUse(person, store.state.pcs.one!), true);
  assert.equal(store.canUse(person, store.state.pcs.copy!), true);
  assert.equal(store.canUse(person, store.state.pcs.two!), false);
});

test("names are cleaned", () => {
  assert.equal(cleanName("  A \n  <b>  ", "x"), "A b");
  assert.equal(cleanName("\u202e", "Guest"), "Guest");
  assert.equal(cleanName("x".repeat(90), "").length, 40);
});

test("joining needs a valid invitation and gives a protected cookie", async () => {
  assert.equal((await call("POST", "/api/join", "", { token: "", name: "X" })).status, 404);
  const joined = await call("POST", "/api/join", "", { token: "invite-one", name: "Ben" });
  assert.match(joined.headers.get("set-cookie")!, /HttpOnly; SameSite=Lax/);
  const cookie = cookieOf(joined);
  assert.equal((await (await call("GET", "/api/me", cookie)).json()).name, "Ben");
  assert.equal((await call("GET", "/api/pcs/two/files", cookie)).status, 403);
  assert.equal((await call("GET", "/api/setup", cookie)).status, 403);
  assert.equal((await call("POST", "/api/pcs/one/link", cookie)).status, 403);
  assert.equal((await call("PATCH", "/api/pcs/one", cookie, { name: "Mine" })).status, 403);
  assert.equal((await call("PATCH", "/api/me", cookie, { name: "Eve" }, { origin: "http://evil.example" })).status, 403);
});

test("only the host link makes a host", async () => {
  assert.equal((await call("GET", "/host?key=nope")).status, 403);
  const cookie = cookieOf(await call("GET", `/host?key=${store.state.hostKey}`));
  assert.equal((await (await call("GET", "/api/me", cookie)).json()).host, true);
  assert.equal((await call("PATCH", "/api/pcs/one", cookie, { name: "Renamed" })).status, 200);
  assert.equal(store.state.pcs.one!.name, "Renamed");
});

test("settings belong to one PC and only the host changes them", async () => {
  const cookie = cookieOf(await call("GET", `/host?key=${store.state.hostKey}`));
  const guest = cookieOf(await call("POST", "/api/join", "", { token: "invite-one", name: "Cleo" }));
  const id = guest.split("=")[1]!.split(".")[0]!, { one, two, copy } = store.state.pcs as Record<string, StoredPc>;
  assert.equal((await call("PATCH", "/api/settings", guest, { running: 3 })).status, 403);
  assert.equal((await call("PATCH", "/api/settings", cookie, { running: 2 })).status, 200);
  assert.equal(store.settings.running, 2);
  assert.equal((await call("PATCH", "/api/pcs/one/rules", guest, { people: 3 })).status, 403);
  for (const wrong of [{ people: 99 }, { screens: 5 }, { copies: 9 }, { screens: -1 }]) assert.equal((await call("PATCH", "/api/pcs/one/rules", cookie, wrong)).status, 400);
  assert.equal((await call("PATCH", "/api/pcs/copy/rules", cookie, { people: 3, screens: 2, memoryGb: 4 })).status, 200);
  assert.deepEqual([store.rules(one!).people, store.rules(copy!).screens, store.rules(one!).memoryGb], [3, 2, 4]);
  assert.deepEqual([store.rules(two!).people, store.rules(two!).screens], [8, 4]);
  assert.equal(store.rules(copy!).quality, "normal");
  await call("PATCH", "/api/pcs/one/rules", cookie, { quality: "low" });
  await call("PATCH", "/api/pcs/one/rules", cookie, { quality: "best" });
  assert.equal(store.rules(copy!).quality, "low");
  assert.equal((await call("POST", "/api/pcs/one/on", guest)).status, 403);
  assert.equal((await call("GET", "/api/pcs/one/files", guest)).status, 403);
  assert.equal((await call("PATCH", "/api/pcs/one/rules", cookie, { starts: [id] })).status, 200);
  const person = store.state.people[id]!;
  assert.deepEqual([store.mayStart(person, one!), store.mayStart(person, copy!), store.mayStart(person, two!)], [true, true, false]);
  assert.equal((await call("PATCH", "/api/pcs/one/rules", cookie, { starts: [], start: true })).status, 200);
  assert.equal(store.mayStart(person, one!), true);
});

test("guests can only do what the PC allows", async () => {
  const cookie = cookieOf(await call("GET", `/host?key=${store.state.hostKey}`));
  const guest = cookieOf(await call("POST", "/api/join", "", { token: "invite-one", name: "Finn" }));
  assert.equal((await call("GET", "/api/pcs/one/link", guest)).status, 200);
  assert.equal((await call("PATCH", "/api/pcs/one/rules", cookie, { copies: 0, programs: false, invite: false, start: true })).status, 200);
  assert.equal((await call("GET", "/api/pcs/one/link", guest)).status, 403);
  assert.equal((await call("POST", "/api/pcs/one/branch", guest, {})).status, 403);
  assert.equal((await call("GET", "/api/pcs/copy/merge", guest)).status, 403);
  assert.equal((await call("POST", "/api/pcs/one/programs", guest, { packages: ["sl"] })).status, 403);
  assert.equal((await call("GET", "/api/pcs/one/link", cookie)).status, 200);
});

test("guests without screens or copies are held back, the host is not", async () => {
  const guest = store.addPerson("Gus", false, "two").person, boss = Object.values(store.state.people).find((p) => p.host)!, two = store.state.pcs.two!;
  two.rules = { screens: 0, copies: 0 };
  assert.deepEqual([store.screensFor(guest, two), store.screensFor(boss, two), store.may(guest, two, "copies")], [0, 4, false]);
  assert.equal(store.screensFor(guest, { ...two, createdBy: guest.id }), 1);
  await assert.rejects(host.pcs.branch("two", "Copy", boss.id), /turned off/);
  two.rules = {};
});

test("an own Windows PC needs no Docker and refuses everything that only Linux can do", async () => {
  const cookie = cookieOf(await call("GET", `/host?key=${store.state.hostKey}`));
  const { id } = await (await call("POST", "/api/pcs", cookie, { name: "Mine", own: true, rules: { people: 3 } })).json();
  assert.deepEqual([store.state.pcs[id]!.own, store.rules(store.state.pcs[id]!).people], [true, 3]);
  for (const [method, path] of [["POST", "on"], ["POST", "branch"], ["GET", "files"], ["GET", "programs"], ["GET", "saves"]]) assert.equal((await call(method!, `/api/pcs/${id}/${path}`, cookie, method === "POST" ? {} : undefined)).status, 409);
  assert.equal((await call("GET", `/api/pcs/${id}/link`, cookie)).status, 200);
  assert.equal((await call("DELETE", `/api/pcs/${id}`, cookie)).status, 200);
  assert.equal(store.state.pcs[id], undefined);
});

test("settings from an older version move into every PC", () => {
  const old = mkdtempSync(join(tmpdir(), "cloudpc-old-"));
  const person = { id: "p", name: "Old", color: "#000", host: false, secret: "x", roots: ["one"], mayStart: true };
  writeFileSync(join(old, "state.json"), JSON.stringify({ hostKey: "k", pcs: { one: { ...pc("one"), rules: { copy: false } }, copy: pc("copy", "one", "one") }, people: { p: person }, settings: { people: 3, cpus: 2, running: 5, autostart: true } }));
  const moved = new Store(old);
  assert.deepEqual([moved.rules(moved.state.pcs.one!).people, moved.rules(moved.state.pcs.copy!).cpus], [3, 2]);
  assert.equal(moved.rules(moved.state.pcs.one!).copies, 0);
  assert.deepEqual([moved.settings, moved.state.people.p!.starts], [{ running: 5, autostart: true }, ["one"]]);
  assert.equal(JSON.stringify(new Store(old).state).includes("mayStart"), false);
  rmSync(old, { recursive: true, force: true });
});

test("a PC can only be handed over with a fresh link from the host", async () => {
  const guest = cookieOf(await call("POST", "/api/join", "", { token: "invite-one", name: "Dan" }));
  assert.equal((await call("POST", "/api/pcs/one/give", guest)).status, 403);
  assert.equal((await call("GET", "/api/give/wrong-wrong-wrong-wrong")).ok, false);
  const token = host.handover.offer("one");
  assert.throws(() => host.handover.done(token), /no longer works/);
  await assert.rejects(host.handover.take("https://example.com/join/abc", "x"), /not a handover link/);
  await assert.rejects(host.handover.take(`${base}/give/wrong-wrong-wrong-wrong`, "x"), /no longer works/);
});

test("a replaced link stops working", async () => {
  const cookie = cookieOf(await call("GET", `/host?key=${store.state.hostKey}`));
  assert.equal((await call("POST", "/api/pcs/two/link", cookie)).status, 200);
  assert.equal((await call("GET", "/api/invite/invite-two")).status, 404);
});

test("page files stay inside the web folder", async () => {
  const text = (path: string) => new Promise<string>((done) => request(base, { path }, (r) => {
    let all = "";
    r.on("data", (part) => (all += part)).on("end", () => done(all));
  }).end());
  for (const path of ["/../../package.json", "/..%2f..%2fpackage.json", "/..%5c..%5cpackage.json", "/%"]) assert.doesNotMatch(await text(path), /dependencies/, path);
});

test("messages from the PC are put together from any pieces", () => {
  const seen: string[] = [];
  const splitter = new Splitter((kind, screen, data) => seen.push(`${kind}/${screen}/${data}`));
  const all = Buffer.concat([frame({ a: 1 }), Buffer.from([0, 0, 0, 5, 1, 3]), Buffer.from("video")]);
  for (const byte of all) splitter.push(Buffer.from([byte]));
  splitter.push(all);
  assert.deepEqual(seen, ['0/0/{"a":1}', "1/3/video", '0/0/{"a":1}', "1/3/video"]);
});

test("nonsense from inside a PC only ends its connection", async () => {
  for (const nonsense of [Buffer.from([0, 0, 0, 2, 0, 0, 123, 123]), frame(null as any), Buffer.from([255, 255, 255, 255, 0, 0])]) {
    const pc = createServer((socket) => socket.on("error", () => {}).once("data", () => {
      socket.write(frame({ op: "ready", version: 1 }));
      setTimeout(() => socket.write(nonsense), 20);
    })).listen(0, "127.0.0.1");
    await new Promise((done) => pc.once("listening", done));
    const agent = await Agent.open((pc.address() as AddressInfo).port, "token", 1000);
    await new Promise<void>((done) => agent.once("closed", done));
    pc.close();
  }
});
