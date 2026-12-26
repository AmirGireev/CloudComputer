// Runs one PC on two Cloud-PC installations and checks that both stay in the same state.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Guest, inside, step, until, wait } from "./guest.ts";

const offline = process.argv.includes("offline");
const net = await createRequire(import.meta.url)("hyperdht/testnet")(4);
const data = mkdtempSync(join(tmpdir(), "cloudpc-twins-"));
Object.assign(process.env, { CLOUDPC_PORT: "4796", CLOUDPC_HOME_PORT: "4797", CLOUDPC_DATA: data, CLOUDPC_MEMORY_GB: "2", CLOUDPC_BOOTSTRAP: String(net.bootstrap[0].port) });
const { createHost } = await import("../src/server.ts");
const { Store } = await import("../src/store.ts");

async function computer(name: string, port: number) {
  const host = createHost(new Store(join(data, name))), base = `http://localhost:${port}`, guest = new Guest(base);
  await new Promise<void>((done) => host.server.listen(port, "127.0.0.1", done));
  await host.setup.check();
  assert.equal(host.setup.state.image, "ready", "Set up Linux in the app first");
  await guest.request("GET", `/host?key=${host.store.state.hostKey}`);
  await guest.api("PATCH", "me", { name });
  await guest.connect();
  return { host, guest, base };
}

const a = await computer("Ann", 4796), b = await computer("Ben", 4798);
let one = "", two = "", copy = "";
const view = (side: typeof a, id: string) => side.guest.state?.pcs.find((pc: any) => pc.id === id);
const mode = (side: typeof a, id: string) => side.guest.request("POST", `/api/pcs/${id}/on`, {}).then(async (r) => ({ status: r.status, ...((await r.json()) as any) }));
const files = (id: string) => inside(id, "cd ~ && find Desktop -exec stat -c '%n %a %U' {} + | grep -v 'Desktop 755' | sort; cat Desktop/plan.txt; sha256sum Desktop/big.bin; cat /usr/local/bin/tool; ls /usr/games/sl 2>&1 || true");
const calm = (side: typeof a, id: string) => until("the copy", () => view(side, id)?.twin && !view(side, id).twin.first && !view(side, id).twin.busy, 90_000).catch((problem) => {
  console.log(JSON.stringify(view(side, id)?.twin));
  throw problem;
});

const show = () => {
  for (const { host } of [a, b]) {
    const t = host.twins as any, pcs = host.pcs as any;
    console.log(JSON.stringify({ live: [...pcs.live].map(([id, l]: any) => [id, l.status, l.note, !!l.agent]), hidden: [...pcs.hidden.keys()], starting: [...pcs.starting.keys()], busy: [...t.busy], gotten: [...t.gotten].map(([k, v]: any) => [k.slice(0, 6), v]), known: [...t.known.values()].map((m: any) => [...m.values()].map((x: any) => [x.on, x.book, x.top])), trouble: [...t.trouble], twin: Object.values(host.store.state.pcs).map((p) => p.twin && [p.twin.book, p.twin.top, Object.values(p.twin.seen)]) }));
  }
};
let late = (_: Error) => {};
const tooLong = new Promise<never>((_, fail) => (late = fail));
const limit = setTimeout(() => (show(), late(new Error("The whole test took too long"))), Number(process.env.LIMIT ?? 300) * 1000);

async function check() {
  one = await step("create a PC with files and a program", async () => {
    const { id } = await a.guest.api("POST", "pcs", { name: "Team" });
    await a.host.pcs.on(id);
    one = id;
    inside(id, "cd ~/Desktop && echo first > plan.txt && head -c 30000000 /dev/urandom > big.bin && mkdir -p empty 'deep er/more' && echo ü > 'deep er/more/ä.txt' && ln -s plan.txt link && echo 'echo hi' | sudo tee /usr/local/bin/tool >/dev/null && sudo chmod +x /usr/local/bin/tool && mkdir -p ~/.cache/x && echo no > ~/.cache/x/y");
    if (!offline) assert.deepEqual((await a.guest.api("POST", `pcs/${id}/programs`, { packages: ["sl"] })).failed, []);
    return id;
  });
  two = await step("a friend gets it with a code", async () => {
    const { code } = await a.guest.api("POST", `pcs/${one}/twin`);
    assert.match(code, /^cloud-pc-/);
    const { id } = await b.guest.api("POST", "pcs/take", { link: code });
    two = id;
    await calm(b, id);
    assert.equal(files(id), files(one));
    if (!offline) assert.match(files(id), /^\/usr\/games\/sl$/m);
    assert.equal(inside(id, "ls ~/.cache/x/y 2>/dev/null || echo none"), "none\n");
    assert.equal(view(b, id).status, "off");
    return id;
  });
  await step("while it is on at one computer the other one joins there", async () => {
    await until("the news", () => view(b, two).twin.others[0].on);
    const answer = await mode(b, two);
    assert.match(answer.error, /already on at Ann/);
    const { port, twin } = await b.guest.api("POST", `pcs/${two}/twin/join`);
    const far = new Guest(`http://localhost:${port}`);
    assert.equal((await far.request("GET", "/api/me")).status, 403);
    far.cookie = b.guest.cookie;
    assert.deepEqual(await far.api("GET", "me").then(({ name, host }) => ({ name, host })), { name: "Ben", host: false });
    assert.equal((await far.request("GET", `/twin/${twin}`)).headers.get("location"), `/pc/${one}`);
    assert.match(await (await far.request("GET", "/")).text(), /<div id="root">/);
    assert.equal((await far.request("DELETE", `/api/pcs/${one}`)).status, 403);
    await far.connect();
    await Promise.all([a.guest.enter(one), far.enter(one, 1000, 700)]);
    assert.notEqual(a.guest.at.screen, far.at.screen);
    inside(one, `DISPLAY=:${far.at.screen} nohup xfce4-terminal --disable-server --maximize -x sh -c 'while :; do seq 1 100000; done' >/dev/null 2>&1 &`);
    await wait(2500);
    far.packets = [];
    await wait(3000);
    console.log(`      over the direct connection: ${(far.packets.length / 3).toFixed(0)} frames/s`);
    assert.ok(far.packets.length > 45, String(far.packets.length));
    inside(one, "pkill -x xfce4-terminal; pkill -x seq; true");
    far.socket.close();
  });
  await step("turning off sends the last changes", async () => {
    inside(one, "cd ~/Desktop && echo second > plan.txt && rm link && rmdir empty && rm -r 'deep er' && echo new > new.txt");
    await a.guest.api("POST", `pcs/${one}/off`);
    await calm(b, two);
    assert.equal(inside(two, "cd ~/Desktop && cat plan.txt new.txt; ls | grep -v desktop"), "second\nnew\nbig.bin\nnew.txt\nplan.txt\n");
  });
  await step("then the friend turns it on and changes go back", async () => {
    assert.equal((await mode(b, two)).status, 200);
    await until("the news", () => view(a, one).twin.others[0].on);
    assert.match((await mode(a, one)).error, /already on at Ben/);
    inside(two, "echo third > ~/Desktop/plan.txt");
    await b.guest.api("POST", `pcs/${two}/off`);
    await calm(a, one);
    assert.equal(inside(one, "cat ~/Desktop/plan.txt"), "third\n");
  });
  await step("alone, but nothing newer exists: it starts without a question", async () => {
    await wait(500);
    await b.host.peers.tell();
    await b.host.peers.stop();
    await until("the lost connection", () => !view(a, one).twin.others[0].online);
    assert.equal((await mode(a, one)).status, 200);
    inside(one, "echo ann > ~/Desktop/plan.txt; echo ann > ~/Desktop/ann.txt");
    await a.guest.api("POST", `pcs/${one}/off`);
    await a.host.peers.tell();
    await a.host.peers.stop();
  });
  await step("alone with missed changes: it warns, and a copy works", async () => {
    b.host.peers.look = () => {};
    await b.host.peers.start();
    const answer = await mode(b, two);
    assert.deepEqual([answer.status, answer.stale], [409, true]);
    assert.match(answer.error, /Ann worked on it/);
    const from = performance.now(), lap = (what: string) => console.log(`      ${what} after ${((performance.now() - from) / 1000).toFixed(1)} s`);
    copy = (await b.guest.api("POST", `pcs/${two}/branch`, { name: "Mine" })).id;
    inside(copy, "echo copy > ~/Desktop/copy.txt");
    lap("copy ready");
    assert.equal((await b.guest.request("POST", `/api/pcs/${two}/on`, { anyway: true })).status, 200);
    lap("on");
    inside(two, "sleep 1; echo ben > ~/Desktop/plan.txt; echo ben > ~/Desktop/ben.txt");
    await b.guest.api("POST", `pcs/${two}/off`);
    lap("off");
  });
  await step("both changed the same file: nothing gets lost", async () => {
    delete (b.host.peers as any).look;
    await a.host.peers.start();
    b.host.peers.look();
    await until("both to match", () => [[a, one], [b, two]].some(([side, id]) => view(side as typeof a, id as string).twin?.beside.length), 60_000);
    await until("the same state", () => [[a, b, one, two], [b, a, two, one]].every(([x, y, mine, theirs]: any) => {
      const own = x.host.store.state.pcs[mine].twin, other = y.host.store.state.pcs[theirs].twin;
      return own.seen[other.me]?.top === other.top;
    }), 30_000);
    await Promise.all([calm(a, one), calm(b, two)]);
    await wait(1500);
    const look = "cd ~/Desktop && for f in *.txt; do echo \"$f: $(cat \"$f\")\"; done";
    const seen = [one, two].map((id) => inside(id, look));
    assert.equal(seen[0], seen[1]);
    assert.equal(seen[0], "ann.txt: ann\nben.txt: ben\nnew.txt: new\nplan (Ann).txt: ann\nplan.txt: ben\n");
  });
  await step("the copy comes back into the matched PC", async () => {
    const plan = await b.guest.api("GET", `pcs/${copy}/merge`);
    assert.deepEqual(plan.files.map((f: any) => `${f.path} ${f.action}`), ["/home/pc/Desktop/copy.txt add"]);
    await b.guest.api("POST", `pcs/${copy}/merge`, { id: plan.id, choices: {} });
    await b.guest.api("DELETE", `pcs/${copy}`);
    copy = "";
    await b.guest.api("POST", `pcs/${two}/off`);
    await calm(a, one);
    assert.equal(inside(one, "cat ~/Desktop/copy.txt"), "copy\n");
  });
  await step("taking it back leaves the friend a PC of their own", async () => {
    await a.guest.api("DELETE", `pcs/${one}/twin/${view(a, one).twin.others[0].key}`);
    await until("the end", () => view(b, two).twin === null && view(a, one).twin.others.length === 0);
    assert.equal(a.host.peers.online(await b.host.peers.key()), false);
    assert.equal((await mode(b, two)).status, 200);
    assert.equal(inside(two, "cat ~/Desktop/copy.txt"), "copy\n");
  });
}

try {
  await Promise.race([check(), tooLong]);
} catch (problem) {
  console.log((problem as Error).message);
  process.exitCode = 1;
} finally {
  clearTimeout(limit);
  for (const [side, ids] of [[a, [one]], [b, [copy, two]]] as const) for (const id of ids) if (id) await side.host.pcs.remove(id).catch((problem: Error) => console.log(problem.message));
  await Promise.all([a, b].map(({ host }) => host.peers.stop()));
  await net.destroy();
  rmSync(data, { recursive: true, force: true });
  process.exit();
}
