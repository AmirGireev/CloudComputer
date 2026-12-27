// Tests the fixed link: the website remembers the address, and friends are recognised at every new one.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { config } from "../src/config.ts";
import { deviceOf } from "../src/device.ts";
import { createHost } from "../src/server.ts";
import { ShareState } from "../src/sharing.ts";
import { secret, Store } from "../src/store.ts";

const folder = mkdtempSync(join(tmpdir(), "cloudpc-link-"));
const store = new Store(folder);
store.state.pcs = { mine: { id: "mine", name: "Mine", root: "mine", parent: null, image: "", token: "t", invite: "invitation-of-this-pc", createdBy: "none", createdAt: 1, own: true } };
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

const knock = (body: object, origin = config.site) => fetch(`${base}/welcome`, { method: "POST", headers: { origin }, body: JSON.stringify(body) });
const enter = (body: Record<string, string>, origin = config.site) => fetch(`${base}/welcome/in`, { method: "POST", redirect: "manual", headers: { origin }, body: new URLSearchParams(body) });
const token = "invitation-of-this-pc";

test("a friend gives a name once and is the same person afterwards", async () => {
  const pass = secret();
  const first = await knock({ token, pass });
  assert.equal(first.headers.get("access-control-allow-origin"), config.site);
  assert.deepEqual(await first.json(), { name: "Mine", known: false });
  assert.deepEqual(await (await knock({ token, pass, name: "Ben" })).json(), { name: "Mine", known: true });
  assert.deepEqual(await (await knock({ token, pass })).json(), { name: "Mine", known: true });
  const people = async () => {
    const answer = await enter({ token, pass });
    assert.deepEqual([answer.status, answer.headers.get("location")], [303, "/pc/mine"]);
    const cookie = answer.headers.get("set-cookie")!;
    assert.match(cookie, /HttpOnly/);
    return (await fetch(`${base}/api/me`, { headers: { cookie: cookie.split(";")[0]! } })).json();
  };
  const ben = await people();
  assert.equal(ben.name, "Ben");
  assert.deepEqual(await people(), ben);
  assert.equal(JSON.stringify(store.state).includes(pass), false);
});

test("the fixed link does not let a banned friend in until the ban ends", async () => {
  const pass = secret();
  await knock({ token, pass, name: "Zoe" });
  const zoe = store.personWith(pass)!;
  store.ban(zoe, "mine", true);
  assert.deepEqual([(await knock({ token, pass })).status, (await knock({ token, pass, name: "New" })).status, (await enter({ token, pass })).status], [403, 403, 403]);
  store.ban(zoe, "mine", false);
  assert.equal((await enter({ token, pass })).status, 303);
});

test("other websites, wrong passes and replaced links stay out", async () => {
  const pass = secret(), count = Object.keys(store.state.people).length;
  assert.equal((await knock({ token, pass, name: "Eve" }, "https://evil.example")).status, 403);
  assert.equal((await enter({ token, pass }, "https://evil.example")).status, 403);
  assert.equal((await enter({ token, pass })).status, 401);
  assert.equal((await knock({ token, pass: "short", name: "Eve" })).status, 400);
  host.pcs.renewInvite("mine");
  assert.equal((await knock({ token, pass, name: "Eve" })).status, 404);
  assert.equal(Object.keys(store.state.people).length, count);
});

test("the website stores an address only for the owner of the link", async () => {
  const path = "../../site/api/at.mjs", { GET, PUT } = await import(path), real = globalThis.fetch, kept = new Map<string, string>();
  const put = (body: unknown) => PUT(new Request("https://site.test/api/at", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }));
  const key = secret(), id = createHash("sha256").update(key).digest("base64url").slice(0, 16), address = "https://some-new-words.trycloudflare.com";
  const get = async () => (await GET(new Request(`https://site.test/api/at?id=${id}`))).json();
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.KV_REST_API_URL;
  assert.equal((await put({ key, address })).status, 503);
  Object.assign(process.env, { KV_REST_API_URL: "https://kv.test", KV_REST_API_TOKEN: "test" });
  globalThis.fetch = (async (_url: string, { body }: { body: string }) => {
    const [command, name, value] = JSON.parse(body);
    if (command === "SET") kept.set(name, value);
    return Response.json({ result: command === "GET" ? (kept.get(name) ?? null) : "OK" });
  }) as typeof fetch;
  try {
    assert.deepEqual(await get(), { address: "" });
    assert.equal((await put({ key, address })).status, 200);
    assert.deepEqual(await get(), { address });
    assert.equal((await put({ key: secret(), address: "https://other.trycloudflare.com" })).status, 200);
    assert.deepEqual(await get(), { address });
    for (const wrong of [{ key, address: "https://evil.example" }, { key, address: `${address}.evil.example` }, { key: id, address }, "nonsense", "null", { key, address: 5 }]) assert.equal((await put(wrong)).status, 400);
    assert.equal((await GET(new Request("https://site.test/api/at?id=x"))).status, 400);
    assert.deepEqual(await get(), { address });
  } finally {
    globalThis.fetch = real;
  }
});

test("the shown link is the fixed one as long as the website knows the address", () => {
  assert.match(host.share.link("abc"), /\/join\/abc$/);
  host.share.state = { ...host.share.state, internet: "on", fixed: true };
  const id = createHash("sha256").update(store.linkKey()).digest("base64url").slice(0, 16);
  assert.equal(host.share.link("abc"), `${config.site}/j/#${id}.abc`);
  assert.match(host.share.link("abc", "give"), /\/give\/abc$/);
});

test("the same name in another browser gets a number", () => {
  const fresh = mkdtempSync(join(tmpdir(), "cloudpc-names-")), first = new Store(fresh);
  try {
    assert.deepEqual([1, 2, 3].map(() => first.addPerson("Amy", false).person.name), ["Amy", "Amy (2)", "Amy (3)"]);
    for (const known of Object.values(first.state.people)) known.name = "Amy";
    first.save();
    const names = Object.values(new Store(fresh).state.people).map((known) => known.name);
    assert.equal(names[0], "Amy");
    assert.equal(new Set(names).size, 3);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
  assert.equal(deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"), "iPhone, Safari");
  assert.equal(deviceOf("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36"), "Android, Chrome");
});

test("the internet link comes back after a start, but not once it was switched off", async () => {
  const boss = store.addPerson("Boss", true), wish = (internet: boolean) => fetch(`${base}/api/share`, { method: "POST", headers: { cookie: `cloudpc=${boss.cookie}` }, body: JSON.stringify({ internet }) });
  const share = new ShareState(() => {}, () => "key"), wanted = () => new Store(folder).state.internetOpen === true, real = host.share.setInternet;
  let starts = 0, works = 3;
  share.setInternet = () => void (share.state = { ...share.state, internet: ++starts === works ? "on" : "off" });
  host.share.setInternet = () => {};
  try {
    await share.reopen(wanted, [1, 1, 1]);
    assert.equal(starts, 0);
    assert.equal((await wish(true)).status, 200);
    await share.reopen(wanted, [1, 1, 1]);
    assert.deepEqual([starts, share.state.internet], [3, "on"]);
    await wish(false);
    works = 0;
    await share.reopen(wanted, [1, 1, 1]);
    assert.equal(starts, 3);
  } finally {
    host.share.setInternet = real;
  }
});
