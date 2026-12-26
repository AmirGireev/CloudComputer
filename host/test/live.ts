// Runs two people against a real shared PC and checks everything from joining to merging.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { request as rawRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

const part = process.argv[2];
const together = !part || part === "together", branches = !part || part === "branches", crowd = !part || part === "crowd";
const port = 4790 + 2 * ["together", "branches", "crowd"].indexOf(part ?? "together");
const data = mkdtempSync(join(tmpdir(), "cloudpc-test-"));
Object.assign(process.env, { CLOUDPC_PORT: String(port), CLOUDPC_HOME_PORT: String(port + 1), CLOUDPC_DATA: data, CLOUDPC_MEMORY_GB: "2" });
const { createHost } = await import("../src/server.ts");
const { Store } = await import("../src/store.ts");
const { PACKET } = await import("../../shared/protocol.ts");
const host = createHost();
const base = `http://localhost:${port}`;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const inside = (pc: string, script: string) => execFileSync("docker", ["exec", "-u", "pc", `cloudpc-${pc}`, "sh", "-c", script], { encoding: "utf8" });
const times: Record<string, string> = {};

async function step<T>(name: string, work: () => Promise<T>) {
  const start = performance.now();
  try {
    const value = await work();
    console.log(`ok    ${name} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
    return value;
  } catch (problem) {
    console.log(`FAIL  ${name}\n${(problem as Error).stack}`);
    process.exitCode = 1;
    throw problem;
  }
}

async function until<T>(what: string, look: () => T | Promise<T>, limit = 25_000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    const value = await look();
    if (value) return value;
    await wait(60);
  }
  throw new Error(`Waited too long for ${what}`);
}

class Guest {
  cookie = "";
  state: any = null;
  at: any = null;
  cursors: any[] = [];
  clip = "";
  lost = "";
  shapes = 0;
  packets: { kind: number; key: boolean; size: number; time: number }[] = [];
  socket!: WebSocket;

  async request(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const raw = typeof body === "string" || body instanceof Uint8Array;
    const response = await fetch(base + path, {
      method, redirect: "manual",
      headers: { cookie: this.cookie, ...(raw ? {} : { "Content-Type": "application/json" }), ...extra },
      body: (body === undefined ? undefined : raw ? body : JSON.stringify(body)) as BodyInit,
    });
    const set = response.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!;
    return response;
  }

  async api(method: string, path: string, body?: unknown) {
    const response = await this.request(method, `/api/${path}`, body);
    const value: any = await response.json();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${value.error}`);
    return value;
  }

  async connect() {
    this.socket = new WebSocket(`ws://localhost:${port}/live`, { headers: { cookie: this.cookie, origin: base } });
    this.socket.on("message", (packet: Buffer, binary: boolean) => {
      if (binary) return void this.packets.push({ kind: packet[0]!, key: packet[1] === 1, size: packet.length, time: performance.now() });
      const message = JSON.parse(packet.toString());
      if (message.t === "state") this.state = message;
      if (message.t === "at") this.at = message;
      if (message.t === "size") Object.assign(this.at, { width: message.width, height: message.height });
      if (message.t === "cursors") this.cursors = message.list;
      if (message.t === "shape") this.shapes++;
      if (message.t === "clip") this.clip = message.text;
      if (message.t === "lost") this.lost = message.reason;
    });
    await new Promise((done, fail) => this.socket.once("open", done).once("error", fail));
  }

  send(message: object) {
    this.socket.send(JSON.stringify(message));
  }

  async enter(pc: string, width = 1280, height = 800, codec = "h264", second = false) {
    this.at = null;
    this.packets = [];
    this.send({ t: "codec", codec });
    this.send({ t: "enter", pc, width, height, phone: false, second });
    return this.arrive();
  }

  async view(pc: string, screen: number, second = false) {
    this.at = null;
    this.packets = [];
    this.send({ t: "view", pc, screen, second });
    return this.arrive();
  }

  async arrive() {
    await until("the screen", () => this.at);
    await until("the first picture", () => this.packets.some((p) => p.kind !== PACKET.audio));
    return this.at.screen as number;
  }

  click(x: number, y: number) {
    this.send({ t: "pointer", x, y, buttons: 1 });
    this.send({ t: "pointer", x, y, buttons: 0 });
  }

  key(sym: number) {
    this.send({ t: "key", sym, down: true });
    this.send({ t: "key", sym, down: false });
  }

  async type(text: string, pace = 40) {
    for (const char of text) {
      this.key(char === "\n" ? 0xff0d : char.charCodeAt(0));
      await wait(pace);
    }
  }
}

const ann = new Guest(), ben = new Guest(), stranger = new Guest();
const windowAt = (pc: string, screen: number, name: string, x: number, file: string) =>
  inside(pc, `cd ~ && DISPLAY=:${screen} XAUTHORITY=$(ls -t /tmp/.cloudpc*/auth 2>/dev/null | head -1) nohup xfce4-terminal --disable-server --title=${name} --geometry=50x20+${x}+60 -x sh -c 'cat > ${file}' >/dev/null 2>&1 &`);
const other = createHost(new Store(join(data, "other")));
let pc = "", branch = "", opened = "", taken = "";

try {
  await new Promise<void>((done) => host.server.listen(port, "127.0.0.1", done));
  await Promise.all([host.setup.check(), other.setup.check()]);
  assert.equal(host.setup.state.image, "ready", "Set up Linux in the app first");

  await step("host link signs in, wrong key does not", async () => {
    assert.equal((await stranger.request("GET", "/host?key=wrong")).status, 403);
    assert.equal((await ann.request("GET", `/host?key=${host.store.state.hostKey}`)).status, 303);
    assert.equal((await ann.api("GET", "me")).host, true);
  });
  pc = await step("create a PC", async () => (await ann.api("POST", "pcs", { name: "Team" })).id);
  await step("invite: guest joins, stranger stays out", async () => {
    const { link } = await ann.api("GET", `pcs/${pc}/link`);
    assert.match(link, new RegExp(`^${base}/join/`));
    assert.equal((await ben.api("POST", "join", { token: link.split("/").pop(), name: "Ben" })).pc, pc);
    assert.equal((await stranger.request("GET", `/api/pcs/${pc}/files`)).status, 401);
    assert.equal((await stranger.request("POST", "/api/join", { token: "x", name: "X" })).status, 404);
    assert.equal((await ben.request("POST", "/api/pcs", { name: "No" })).status, 403);
    assert.equal((await ben.request("POST", "/api/share", { internet: true })).status, 403);
    assert.equal((await ben.request("DELETE", `/api/pcs/${pc}`)).status, 403);
    assert.equal((await ann.request("POST", `/api/pcs/${pc}/off`, {}, { origin: "http://evil.example" })).status, 403);
  });
  await step("live connection refuses strangers and other websites", async () => {
    for (const headers of [{ origin: base }, { cookie: ann.cookie, origin: "http://evil.example" }]) {
      await assert.rejects(new Promise((done, fail) => new WebSocket(`ws://localhost:${port}/live`, { headers }).once("open", done).once("error", fail)));
    }
  });
  const [annScreen, benScreen] = await step("both get their own screen with a picture", async () => {
    await Promise.all([ann.connect(), ben.connect()]);
    const screens = await Promise.all([ann.enter(pc), ben.enter(pc, 1000, 700)]);
    assert.notEqual(screens[0], screens[1]);
    assert.equal(ann.packets.find((p) => p.kind === PACKET.h264)?.key, true);
    return screens;
  });
  if (together) {
    await wait(2500);
    await step("two people type into two windows on one screen", async () => {
      await ben.view(pc, annScreen);
      windowAt(pc, annScreen, "one", 20, "one.txt");
      windowAt(pc, annScreen, "two", 640, "two.txt");
      await until("both windows", () => inside(pc, "pgrep -xc cat || true").trim() === "2");
      await wait(900);
      ann.click(200, 250);
      await wait(150);
      ben.click(900, 250);
      await wait(150);
      const a = "The quick brown fox jumps over 13 lazy dogs AND WINS", b = "Sphinx of black quartz JUDGE my vow 987654321 (ok)";
      await Promise.all([ann.type(a + "\n"), ben.type(b + "\n", 47)]);
      await until("the text", () => inside(pc, "cat ~/one.txt ~/two.txt").split("\n").length >= 3, 5000).catch(() => {});
      assert.equal(inside(pc, "cat ~/one.txt"), a + "\n");
      assert.equal(inside(pc, "cat ~/two.txt"), b + "\n");
    });
    await step("everyone sees the other pointer", async () => {
      ben.send({ t: "pointer", x: 700, y: 500, buttons: 0 });
      const ben_ = await until("the pointer", () => ann.cursors.find((c) => c.x === 700 && c.y === 500));
      assert.equal(ann.state.people.find((p: any) => p.id === ben_.person).name, "Ben");
    });
    await step("watch only blocks typing", async () => {
      ann.send({ t: "watchOnly", on: true });
      await until("the setting", () => ben.state.pcs[0].screens.find((s: any) => s.screen === annScreen).watchOnly);
      await ben.type("blocked\n", 5);
      await wait(400);
      assert.doesNotMatch(inside(pc, "cat ~/one.txt ~/two.txt"), /blocked/);
      ann.send({ t: "watchOnly", on: false });
    });
    await step("copy and paste", async () => {
      ann.click(200, 250);
      ann.send({ t: "paste", text: "Grüße 👋" });
      await wait(500);
      const shown = inside(pc, `DISPLAY=:${annScreen} xclip -selection clipboard -o`);
      assert.equal(shown, "Grüße 👋");
      inside(pc, `printf 'from the pc' | DISPLAY=:${annScreen} xclip -selection clipboard -i >/dev/null 2>&1`);
      await until("the copied text", () => ann.clip === "from the pc", 5000);
    });
    await step("mouse shape follows the program", async () => {
      ann.shapes = 0;
      ann.send({ t: "pointer", x: 200, y: 250, buttons: 0 });
      await wait(300);
      ann.send({ t: "pointer", x: 1100, y: 700, buttons: 0 });
      await until("a new shape", () => ann.shapes > 0, 3000);
    });
    await step("picture: speed, delay and data use", async () => {
      inside(pc, `DISPLAY=:${annScreen} nohup xfce4-terminal --disable-server --maximize -x sh -c 'while :; do seq 1 100000; done' >/dev/null 2>&1 &`);
      await wait(2500);
      ann.packets = [];
      const start = performance.now();
      await wait(6000);
      const seconds = (performance.now() - start) / 1000;
      const video = ann.packets.filter((p) => p.kind === PACKET.h264);
      times.scrolling = `${(video.length / seconds).toFixed(1)} frames/s, ${((video.reduce((n, p) => n + p.size, 0) * 8) / seconds / 1e6).toFixed(1)} Mbit/s`;
      assert.ok(video.length / seconds > 18, times.scrolling);
      inside(pc, "pkill -x xfce4-terminal; pkill -x cat; pkill -x seq; true");
      await wait(1500);
      ann.packets = [];
      await wait(2000);
      times.idle = `${((ann.packets.reduce((n, p) => n + p.size, 0) * 8) / 2 / 1e6).toFixed(2)} Mbit/s`;
      const delays: number[] = [];
      for (let i = 0; i < 12; i++) {
        await wait(280);
        ann.packets = [];
        const sent = performance.now();
        if (i % 2) ann.key(0xff1b);
        else {
          ann.send({ t: "pointer", x: 640, y: 300, buttons: 4 });
          ann.send({ t: "pointer", x: 640, y: 300, buttons: 0 });
        }
        delays.push((await until("a change", () => ann.packets.find((p) => p.kind === PACKET.h264), 3000).catch(() => ({ time: sent + 999 }))).time - sent);
      }
      delays.sort((x, y) => x - y);
      times.delay = `${Math.round(delays[6]!)} ms typical, ${Math.round(delays.at(-1)!)} ms worst`;
    });
    await step("changing the window size again and again", async () => {
      for (let i = 0; i < 24; i++, await wait(150)) ann.send({ t: "size", width: i % 2 ? 1280 : 700 + 10 * i, height: i % 3 ? 800 : 420 });
      for (const [width, height] of [[540, 1020], [1280, 800]]) {
        ann.send({ t: "size", width, height });
        await until("the new size", () => ann.at.width === width && ann.at.height === height, 4000);
      }
      ann.packets = [];
      ann.send({ t: "keyframe" });
      await until("a picture", () => ann.packets.some((p) => p.key), 4000);
      assert.equal(ann.lost, "");
    });
    await step("simple picture mode for browsers without video", async () => {
      await ben.enter(pc, 1000, 700, "jpeg");
      assert.ok(ben.packets.some((p) => p.kind === PACKET.jpeg));
      assert.equal(ben.at.screen, benScreen);
    });
    await step("sound", async () => {
      ann.send({ t: "sound", on: true });
      await wait(1200);
      ann.packets = [];
      inside(pc, `python3 - <<'E'
import math,struct,wave
w=wave.open('/tmp/t.wav','wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(48000)
w.writeframes(b''.join(struct.pack('<hh',*[int(9000*math.sin(i/12))]*2) for i in range(48000)))
E`);
      inside(pc, `PULSE_SERVER=unix:/run/cloudpc/sound PULSE_SINK=screen${annScreen} paplay /tmp/t.wav`);
      await wait(600);
      const sound = ann.packets.filter((p) => p.kind === PACKET.audio);
      assert.ok(sound.length > 20 && sound.some((p) => p.size > 60), `${sound.length} packets`);
      ann.send({ t: "sound", on: false });
    });
    await step("a second screen: move a window there, type, watch and close it", async () => {
      const wing = new Guest();
      wing.cookie = ann.cookie;
      await wing.connect();
      await wing.enter(pc, 900, 640, "h264", true);
      assert.deepEqual([wing.at.width, wing.at.height, wing.at.second], [900, 640, true]);
      const x = `DISPLAY=:${annScreen}`, place = () => inside(pc, `${x} xwininfo -name wide | awk '/Absolute upper-left X/ {print $4} /Width/ {print $2}'`).trim().split("\n").map(Number) as [number, number];
      assert.match(inside(pc, `${x} xrandr`), /VNC-1 connected 900x640\+1280\+0/);
      windowAt(pc, annScreen, "wide", 200, "wide.txt");
      await until("the window", () => inside(pc, "pgrep -xc cat || true").trim() === "1");
      await wait(900);
      ann.send({ t: "pointer", x: 400, y: 72, buttons: 0 });
      ann.send({ t: "pointer", x: 400, y: 72, buttons: 1 });
      for (let i = 1; i <= 8; i++, await wait(40)) ann.send({ t: "pointer", x: 400 + 100 * i, y: 80, buttons: 1 });
      for (let i = 1; i <= 8; i++, await wait(40)) ann.send({ t: "pointer", x: 60 * i, y: 90, buttons: 1, second: true });
      ann.send({ t: "pointer", x: 480, y: 90, buttons: 0, second: true });
      await until("the window on the second screen", () => place()[0] >= 1280, 4000);
      await wait(300);
      wing.click(500, 250);
      await wait(150);
      await wing.type("over here\n");
      await until("the text", () => inside(pc, "cat ~/wide.txt") === "over here\n", 4000);
      await ben.view(pc, annScreen, true);
      assert.deepEqual([ben.at.width, ben.at.second], [900, true]);
      wing.socket.close();
      await until("the closed second screen", () => ben.lost, 8000);
      ben.lost = "";
      await until("the window back on the first screen", () => place()[0] + place()[1] <= 1280, 4000);
      inside(pc, "pkill -x cat; true");
    });
  }
  if (branches) {
    await step("files: upload, list, download, stay inside home", async () => {
      const bytes = crypto.getRandomValues(new Uint8Array(65_000));
      const big = Buffer.concat(Array(40).fill(bytes));
      assert.equal((await ben.request("PUT", `/api/pcs/${pc}/file?path=${encodeURIComponent("Desktop/Bild ä '1'.bin")}`, big)).status, 200);
      const list = await ben.api("GET", `pcs/${pc}/files?path=Desktop`);
      assert.equal(list.items.find((f: any) => f.name === "Bild ä '1'.bin").size, big.length);
      const back = Buffer.from(await (await ben.request("GET", `/api/pcs/${pc}/file?path=${encodeURIComponent("Desktop/Bild ä '1'.bin")}`)).arrayBuffer());
      assert.ok(back.equals(big));
      assert.notEqual((await ben.request("PUT", `/api/pcs/${pc}/file?path=../../etc/x`, "x")).status, 200);
      assert.notEqual((await ben.request("GET", `/api/pcs/${pc}/files?path=../../etc`)).status, 200);
      await ben.request("GET", `/api/pcs/${pc}/file?path=../../etc/passwd`).then((r) => r.text()).then((t) => assert.doesNotMatch(t, /root:/), () => {});
    });
    inside(pc, "seq 1 30 > ~/both.txt; echo old > ~/clash.txt; echo old > ~/only.txt; echo x > ~/gone.txt; rm -f ~/one.txt ~/two.txt");
    branch = await step("branch off", async () => (await ben.api("POST", `pcs/${pc}/branch`, { name: "Try" })).id);
    await step("branch has its own screen and the same files", async () => {
      await ben.enter(branch);
      assert.equal(inside(branch, "cat ~/clash.txt"), "old\n");
    });
    await step("install a program in the branch", async () => {
      const { failed } = await ben.api("POST", `pcs/${branch}/programs`, { packages: ["sl"] });
      assert.deepEqual(failed, []);
      assert.match(inside(branch, "ls /usr/games/sl"), /sl/);
    });
    inside(branch, "sed -i 's/^3$/branch/' ~/both.txt; echo branch > ~/clash.txt; echo branch > ~/only.txt; rm ~/gone.txt; mkdir ~/new; echo hi > ~/new/a.txt");
    inside(pc, "sed -i 's/^28$/main/' ~/both.txt; echo main > ~/clash.txt");
    const plan = await step("compare branch and main", async () => ben.api("GET", `pcs/${branch}/merge`));
    await step("merge with a chosen conflict", async () => {
      const seen = Object.fromEntries(plan.files.map((f: any) => [f.path.replace("/home/pc/", ""), f.action]));
      for (const [path, action] of Object.entries({ "both.txt": "merge", "clash.txt": "conflict", "only.txt": "change", "gone.txt": "delete", "new/a.txt": "add" })) assert.equal(seen[path], action, JSON.stringify(seen));
      assert.deepEqual(plan.programs, ["sl"]);
      const done = await ben.api("POST", `pcs/${branch}/merge`, { id: plan.id, choices: { "/home/pc/clash.txt": "both" } });
      assert.deepEqual(done.failed, []);
      assert.equal(inside(pc, "sed -n '3p;28p' ~/both.txt; cat ~/only.txt ~/new/a.txt ~/clash.txt; ls ~ | grep clash; test -e ~/gone.txt || echo gone; test -e /usr/games/sl && echo sl"), "branch\nmain\nbranch\nhi\nmain\nclash (Try).txt\nclash.txt\ngone\nsl\n");
    });
    await step("a second comparison finds only what changed since", async () => {
      inside(branch, "echo branch2 > ~/only.txt; rm -r ~/new");
      const again = await ben.api("GET", `pcs/${branch}/merge`);
      assert.deepEqual(again.files.map((f: any) => `${f.path} ${f.action}`), ["/home/pc/new/a.txt delete", "/home/pc/only.txt change"], JSON.stringify(again.files));
      assert.deepEqual(again.programs, []);
    });
    await step("turn off and on again keeps files", async () => {
      await ann.api("POST", `pcs/${branch}/off`);
      await until("the message", () => ben.lost);
      await ann.api("DELETE", `pcs/${branch}`);
      branch = "";
      await ann.api("POST", `pcs/${pc}/off`);
      await ann.api("POST", `pcs/${pc}/on`);
      assert.equal(inside(pc, "cat ~/only.txt"), "branch\n");
      await ann.enter(pc);
    });
    opened = await step("save as a file and open it as a new PC", async () => {
      const file = Buffer.from(await (await ann.request("GET", `/api/pcs/${pc}/save`)).arrayBuffer());
      times.savedFile = `${(file.length / 1e6).toFixed(1)} MB`;
      assert.equal((await ann.request("POST", "/api/pcs/open", "not a pc")).status, 409);
      const { id, failed } = await ann.api("POST", "pcs/open", file as any);
      assert.deepEqual(failed, []);
      assert.equal(inside(id, "cat ~/only.txt; ls /usr/games/sl"), "branch\n/usr/games/sl\n");
      return id;
    });
    await step("settings reach running PCs", async () => {
      await ann.api("PATCH", "settings", { cpus: 2, memoryGb: 3 });
      const limits = () => execFileSync("docker", ["inspect", `cloudpc-${pc}`, "--format", "{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}"], { encoding: "utf8" }).trim();
      await until("the new limits", () => limits() === `${2e9} ${3 * 2 ** 30}`, 8000).catch(() => assert.fail(limits()));
    });
    await step("a friend turns the PC on without the host, once allowed", async () => {
      await ann.api("POST", `pcs/${pc}/off`);
      assert.equal((await ben.request("POST", `/api/pcs/${pc}/on`, {})).status, 403);
      ben.lost = "";
      ben.send({ t: "enter", pc, width: 1000, height: 700, phone: false });
      assert.match(await until("the answer", () => ben.lost), /Ask the host/);
      await ann.api("PATCH", `people/${ann.state.people.find((p: any) => p.name === "Ben").id}`, { mayStart: true });
      ann.socket.close();
      await ben.enter(pc, 1000, 700);
      assert.equal(ben.state.pcs.find((p: any) => p.id === pc).mayStop, true);
      await ann.connect();
      await ann.enter(pc);
      assert.equal((await ben.request("POST", `/api/pcs/${pc}/off`, {})).status, 403);
    });
    await step("hand the PC over to another Cloud-PC", async () => {
      const { link } = await ann.api("POST", `pcs/${pc}/give`);
      const result = await other.handover.take(link, "someone");
      taken = result.id;
      assert.deepEqual(result.failed, []);
      assert.equal(inside(taken, "cat ~/only.txt; ls /usr/games/sl"), "branch\n/usr/games/sl\n");
      await until("the old PC to turn off", () => ann.state.pcs.find((p: any) => p.id === pc).status === "off");
      assert.ok(ann.state.pcs.find((p: any) => p.id === pc).given);
      await assert.rejects(other.handover.take(link, "someone"), /no longer works/);
    });
    await step("removed people are out at once", async () => {
      const id = ann.state.people.find((p: any) => p.name === "Ben").id;
      const closed = new Promise((done) => ben.socket.once("close", done));
      await ann.api("DELETE", `people/${id}`);
      await closed;
      assert.equal((await ben.request("GET", "/api/me")).status, 401);
    });
  }
  if (crowd) {
    const { link } = await ann.api("GET", `pcs/${pc}/link`);
    const crew: Guest[] = [];
    await step("eight people on one PC, the ninth is told why not", async () => {
      for (let i = 0; i < 7; i++) {
        const guest = new Guest();
        await guest.api("POST", "join", { token: link.split("/").pop(), name: `Guest ${i}` });
        await guest.connect();
        crew.push(guest);
      }
      await Promise.all(crew.slice(0, 6).map((guest) => guest.enter(pc, 1280, 720)));
      crew[6]!.send({ t: "enter", pc, width: 800, height: 600, phone: false });
      assert.match(await until("the answer", () => crew[6]!.lost), /is full/);
      const screens = ann.state.pcs[0].screens.map((s: any) => s.screen);
      assert.equal(new Set(screens).size, 8);
    });
    await step("eight busy screens stay smooth", async () => {
      const everyone = [ann, ben, ...crew.slice(0, 6)];
      await wait(3000);
      for (let n = 1; n <= 8; n++) inside(pc, `DISPLAY=:${n} nohup xfce4-terminal --disable-server --maximize -x sh -c 'i=0; while :; do i=$((i+1)); echo line $i; sleep 0.03; done' >/dev/null 2>&1 &`);
      await wait(5000);
      for (const guest of everyone) guest.packets = [];
      await wait(5000);
      const rates = everyone.map((guest) => guest.packets.length / 5);
      times.eightScreens = `${Math.min(...rates).toFixed(0)} to ${Math.max(...rates).toFixed(0)} frames/s each`;
      times.memory = execFileSync("docker", ["stats", "--no-stream", "--format", "{{.MemUsage}}, {{.CPUPerc}} CPU", `cloudpc-${pc}`], { encoding: "utf8" }).trim();
      assert.ok(Math.min(...rates) > 8, times.eightScreens);
    });
    inside(pc, "pkill -x xfce4-terminal; true");
    await step("an interrupted upload leaves nothing behind", async () => {
      const path = `/api/pcs/${pc}/file?path=broken.bin`;
      await new Promise<void>((done) => {
        const upload = rawRequest(base + path, { method: "PUT", headers: { cookie: ben.cookie, "Content-Length": 5_000_000 } });
        upload.on("error", () => done());
        upload.write(Buffer.alloc(300_000), () => setTimeout(() => upload.destroy(), 300));
      });
      await wait(1200);
      assert.equal(inside(pc, "ls -A ~ | grep broken || echo none"), "none\n");
    });
    await step("a lost connection releases keys and the screen is still there", async () => {
      const before = benScreen;
      ben.send({ t: "key", sym: 0xffe1, down: true });
      ben.socket.terminate();
      await until("the empty seat", () => !ann.state.people.find((p: any) => p.name === "Ben").online);
      await ben.connect();
      assert.equal(await ben.enter(pc, 1000, 700), before);
    });
    await step("the host program can come back to a running PC", async () => {
      host.pcs.state(pc).agent!.close();
      await until("the message", () => ann.lost);
      ann.lost = "";
      assert.equal(await ann.enter(pc), annScreen);
      await until("all screens", () => ann.state.pcs[0].screens.length === 8, 5000);
    });
    await step("the shared PC reaches the internet but not this computer", async () => {
      const probe = (url: string) => inside(pc, `curl -s -m 4 -o /dev/null -w '%{http_code}' ${url} || true`);
      assert.equal(probe(`http://host.docker.internal:${port}/`), "000");
      assert.equal(probe("http://192.168.65.254/"), "000");
      assert.notEqual(probe("https://deb.debian.org/"), "000");
    });
    await step("closing screens frees the seats", async () => {
      await ann.api("DELETE", `pcs/${pc}/screens/${ann.state.pcs[0].screens.at(-1).screen}`);
      await until("the free seat", () => ann.state.pcs[0].screens.length === 7);
      await crew[6]!.enter(pc, 800, 600);
    });
  }
  console.log(`\nEverything passed${part ? ` (${part})` : ""}.`);
} catch {
  process.exitCode = 1;
} finally {
  console.log(times);
  if (taken) await other.pcs.remove(taken).catch((problem) => console.log(problem.message));
  for (const id of [branch, opened, pc].filter(Boolean)) await host.pcs.remove(id).catch((problem) => console.log(problem.message));
  rmSync(data, { recursive: true, force: true });
  process.exit();
}
