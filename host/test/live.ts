// Runs two people against a real shared PC and checks everything from joining to merging.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { request as rawRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { pack } from "../../web/src/pack.ts";
import { Guest as Visitor, inside, step, until, wait } from "./guest.ts";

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
const times: Record<string, string> = {};
class Guest extends Visitor {
  constructor() {
    super(base);
  }
}

const ann = new Guest(), ben = new Guest(), stranger = new Guest();
const windowAt = (pc: string, screen: number, name: string, x: number, file: string) =>
  inside(pc, `cd ~ && DISPLAY=:${screen} XAUTHORITY=$(ls -t /tmp/.cloudpc*/auth 2>/dev/null | head -1) nohup xfce4-terminal --disable-server --title=${name} --geometry=50x20+${x}+60 -x sh -c 'cat > ${file}' >/dev/null 2>&1 &`);
const send = async (guest: Guest, folder: string, files: Record<string, Buffer>) => {
  const packed = Buffer.from(await pack(Object.entries(files).map(([path, bytes]) => ({ path, file: new File([new Uint8Array(bytes)], "x") }))).arrayBuffer());
  const place = `/api/pcs/${pc}/incoming/${crypto.randomUUID()}?folder=${encodeURIComponent(folder)}&total=${packed.length}`, half = packed.length >> 1;
  const first = await guest.request("PUT", `${place}&at=0`, packed.subarray(0, half) as any);
  return first.ok ? (await guest.request("PUT", `${place}&at=${half}`, packed.subarray(half) as any)).status : first.status;
};
const other = createHost(new Store(join(data, "other")));
let pc = "", branch = "", second = "", opened = "", taken = "";

try {
  await new Promise<void>((done) => host.server.listen(port, "127.0.0.1", done));
  await Promise.all([host.setup.check(), other.setup.check()]);
  assert.equal(host.setup.state.image, "ready", "Set up Linux in the app first");

  await step("host link signs in, wrong key does not", async () => {
    assert.equal((await stranger.request("GET", "/host?key=wrong")).status, 403);
    assert.equal((await ann.request("GET", `/host?key=${host.store.state.hostKey}`)).status, 303);
    assert.equal((await ann.api("GET", "me")).host, true);
  });
  pc = await step("create a PC", async () => {
    const { id } = await ann.api("POST", "pcs", { name: "Team" });
    await host.pcs.on(id);
    return id;
  });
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
      await until("the setting", () => ben.state.pcs[0].screens.find((s: any) => s.screen === annScreen).parts[0].watchOnly);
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
    await step("more screens: move a window there, type, watch and close it", async () => {
      const wing = new Guest(), third = new Guest(), float = new Guest();
      for (const guest of [wing, third, float]) {
        guest.cookie = ann.cookie;
        await guest.connect();
      }
      await wing.enter(pc, 900, 640, "h264", "new");
      await third.enter(pc, 800, 600, "h264", "new");
      assert.deepEqual([wing.at.width, wing.at.height, wing.at.part, third.at.part], [900, 640, 1, 2]);
      const x = `DISPLAY=:${annScreen}`, place = () => Number(inside(pc, `${x} xwininfo -name wide | awk '/Absolute upper-left X/ {print $4}'`));
      assert.match(inside(pc, `${x} xrandr`), /VNC-1 connected 900x640\+1280\+0[^]*VNC-2 connected 800x600\+2180\+0/);
      windowAt(pc, annScreen, "wide", 200, "wide.txt");
      await until("the window", () => inside(pc, "pgrep -xc cat || true").trim() === "1");
      await wait(900);
      ann.send({ t: "pointer", x: 400, y: 72, buttons: 0 });
      ann.send({ t: "pointer", x: 400, y: 72, buttons: 1 });
      for (let i = 1; i <= 8; i++, await wait(40)) ann.send({ t: "pointer", x: 400 + 100 * i, y: 80, buttons: 1 });
      for (let i = 1; i <= 8; i++, await wait(40)) ann.send({ t: "pointer", x: 60 * i, y: 90, buttons: 1, part: 2 });
      ann.send({ t: "pointer", x: 400, y: 90, buttons: 0, part: 2 });
      await until("the window on the third screen", () => place() >= 2180, 4000);
      await wait(300);
      third.click(400, 250);
      await wait(150);
      await third.type("over here\n");
      await until("the text", () => inside(pc, "cat ~/wide.txt") === "over here\n", 4000);
      await ben.view(pc, annScreen, 2);
      const lock = async (on: boolean) => {
        ann.send({ t: "watchOnly", on, part: 2 });
        await until("the setting", () => {
          const parts = ben.state.pcs[0].screens.find((s: any) => s.screen === annScreen).parts;
          return parts[2].watchOnly === on && !parts[0].watchOnly;
        });
      };
      await lock(true);
      await ben.type("no\n", 20);
      await ben.view(pc, annScreen, 0);
      await ben.type("sneaky\n", 20);
      ben.send({ t: "pointer", x: 300, y: 300, buttons: 0 });
      await until("the pointer on the open screen", () => inside(pc, `${x} xdotool getmouselocation 2>/dev/null || python3 -c "from Xlib import display; p=display.Display(':${annScreen}').screen().root.query_pointer(); print(f'x:{p.root_x} y:{p.root_y}')"`).startsWith("x:300 y:300"), 4000);
      ben.send({ t: "pointer", x: 200, y: 200, buttons: 0, part: 2 });
      await wait(400);
      assert.equal(inside(pc, "cat ~/wide.txt"), "over here\n");
      await lock(false);
      await ben.view(pc, annScreen, 2);
      ben.click(400, 250);
      await wait(200);
      await ben.type("allowed\n", 40);
      await until("the allowed text", () => inside(pc, "cat ~/wide.txt") === "over here\nallowed\n", 4000);
      float.send({ t: "codec", codec: "h264" });
      float.send({ t: "view", pc, screen: annScreen, part: 2, side: true });
      await float.arrive();
      float.send({ t: "size", width: 400, height: 300 });
      await wait(500);
      assert.deepEqual([ben.at.width, ben.at.part, float.at.width], [800, 2, 800]);
      await until("a preview of every screen", () => [0, 1, 2].every((part) => ann.thumbs.has(`${annScreen}/${part}`)), 9000);
      assert.equal((await ben.request("DELETE", `/api/pcs/${pc}/screens/${annScreen}/1`)).status, 409);
      await ann.api("DELETE", `pcs/${pc}/screens/${annScreen}/1`);
      await until("the owner to land on another screen", () => wing.at.part === 0, 4000);
      await wait(900);
      assert.ok(place() >= 1280 && place() < 2080, String(place()));
      assert.equal(ben.lost, "");
      await ann.api("DELETE", `pcs/${pc}/screens/${annScreen}/2`);
      await until("the closed screen", () => ben.lost && float.lost, 4000);
      ben.lost = "";
      await until("the window back on the first screen", () => place() < 1280, 4000);
      inside(pc, "pkill -x cat; true");
      for (const guest of [wing, third, float]) guest.socket.close();
    });
    await step("the limit of screens counts and four stay smooth", async () => {
      const wings = [new Guest(), new Guest(), new Guest()];
      for (const guest of wings) {
        guest.cookie = ann.cookie;
        await guest.connect();
      }
      const own = new Guest(), late = new Guest();
      own.cookie = ben.cookie;
      await own.connect();
      await ann.api("PATCH", `pcs/${pc}/rules`, { screens: 1 });
      own.send({ t: "enter", pc, width: 1280, height: 800, phone: false, part: "new" });
      assert.match(await until("the answer", () => own.lost), /1 screen/);
      await ann.api("PATCH", `pcs/${pc}/rules`, { screens: 0 });
      await late.api("POST", "join", { token: ann.state.invites[pc], name: "Late" });
      await late.connect();
      assert.equal(await late.enter(pc, 900, 600), annScreen);
      late.socket.close();
      own.socket.close();
      await ann.api("PATCH", `pcs/${pc}/rules`, { screens: 4 });
      for (const guest of wings) await guest.enter(pc, 1280, 800, "h264", "new");
      await ann.enter(pc);
      for (let i = 0; i < 4; i++) inside(pc, `DISPLAY=:${annScreen} nohup xfce4-terminal --disable-server --geometry=90x30+${1280 * i + 60}+60 -x sh -c 'i=0; while :; do i=$((i+1)); echo line $i; sleep 0.03; done' >/dev/null 2>&1 &`);
      await wait(4000);
      const all = [ann, ...wings];
      for (const guest of all) guest.packets = [];
      await wait(5000);
      const rates = all.map((guest) => guest.packets.length / 5);
      times.fourScreens = `${Math.min(...rates).toFixed(0)} to ${Math.max(...rates).toFixed(0)} frames/s each, ${execFileSync("docker", ["stats", "--no-stream", "--format", "{{.MemUsage}}, {{.CPUPerc}} CPU", `cloudpc-${pc}`], { encoding: "utf8" }).trim()}`;
      inside(pc, "pkill -x xfce4-terminal; true");
      assert.ok(Math.min(...rates) > 15, times.fourScreens);
      for (const part of [3, 2, 1]) await ann.api("DELETE", `pcs/${pc}/screens/${annScreen}/${part}`);
      for (const guest of wings) guest.socket.close();
    });
  }
  if (branches) {
    await step("files: upload, list, download, stay inside home", async () => {
      const bytes = crypto.getRandomValues(new Uint8Array(65_000));
      const big = Buffer.concat(Array(40).fill(bytes));
      assert.equal(await send(ben, "Desktop", { "Bild ä '1'.bin": big, "Ordner/tief/leer.txt": Buffer.alloc(0), [`Ordner/${"lang ".repeat(30)}.txt`]: Buffer.from("x") }), 200);
      const list = await ben.api("GET", `pcs/${pc}/files?path=Desktop`);
      assert.equal(list.items.find((f: any) => f.name === "Bild ä '1'.bin").size, big.length);
      const back = Buffer.from(await (await ben.request("GET", `/api/pcs/${pc}/file?path=${encodeURIComponent("Desktop/Bild ä '1'.bin")}`)).arrayBuffer());
      assert.ok(back.equals(big));
      assert.equal(inside(pc, "find ~/Desktop/Ordner -type f | wc -l; stat -c %U ~/Desktop/Ordner; ls -A ~/.cache | grep incoming || echo none"), "2\npc\nnone\n");
      assert.equal(await send(ben, "Desktop", { "Ordner/neu.txt": Buffer.from("new") }), 200);
      assert.equal(inside(pc, "find ~/Desktop/Ordner -type f | wc -l"), "3\n");
      assert.notEqual(await send(ben, "../../etc", { x: Buffer.from("x") }), 200);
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
    inside(branch, "sed -i 's/^3$/branch/' ~/both.txt; echo branch > ~/clash.txt; echo branch > ~/only.txt; rm ~/gone.txt; mkdir ~/new; echo hi > ~/new/a.txt; mkdir -p ~/.config/tool/logs; echo b > ~/.config/tool/config.toml; echo b > ~/.config/tool/logs/a.log");
    inside(pc, "mkdir -p ~/.config/tool; echo a > ~/.config/tool/config.toml");
    inside(pc, "sed -i 's/^28$/main/' ~/both.txt; echo main > ~/clash.txt");
    const plan = await step("compare branch and main", async () => ben.api("GET", `pcs/${branch}/merge`));
    await step("merge with a chosen conflict", async () => {
      const seen = Object.fromEntries(plan.files.map((f: any) => [f.path.replace("/home/pc/", ""), f.action]));
      for (const [path, action] of Object.entries({ "both.txt": "merge", "clash.txt": "conflict", "only.txt": "change", "gone.txt": "delete", "new/a.txt": "add" })) assert.equal(seen[path], action, JSON.stringify(seen));
      assert.equal(Object.keys(seen).length, 5, JSON.stringify(seen));
      assert.deepEqual(plan.programs, ["sl"]);
      const done = await ben.api("POST", `pcs/${branch}/merge`, { id: plan.id, choices: { "/home/pc/clash.txt": "both" } });
      assert.deepEqual(done.failed, []);
      assert.equal(inside(pc, "sed -n '3p;28p' ~/both.txt; cat ~/only.txt ~/new/a.txt ~/clash.txt; ls ~ | grep clash; test -e ~/gone.txt || echo gone; test -e /usr/games/sl && echo sl"), "branch\nmain\nbranch\nhi\nmain\nclash (Try).txt\nclash.txt\ngone\nsl\n");
    });
    const mixed = "sed -n '3p;28p' ~/both.txt; cat ~/only.txt ~/clash.txt; ls ~ | grep clash; test -e ~/gone.txt && echo there; test -e ~/new && echo new; test -e /usr/games/sl && echo sl; true";
    await step("undo the merge, then undo the undo", async () => {
      const merged = inside(pc, mixed), saves = await ben.api("GET", `pcs/${pc}/saves`);
      const before = saves.find((save: any) => save.kind === "merge");
      assert.equal(before.label, "Before merging Try");
      const seen = await ben.api("GET", `pcs/${pc}/saves/${before.id}`);
      assert.deepEqual([seen.removes, seen.installs], [["sl"], []]);
      const done = await ben.api("POST", `pcs/${pc}/saves/${before.id}`, { label: "before" });
      assert.deepEqual([done.failed, done.programs], [[], []]);
      assert.equal(inside(pc, mixed), "3\nmain\nold\nmain\nclash.txt\nthere\n");
      assert.equal((await ben.api("GET", `pcs/${branch}/merge`)).files.length, 5);
      const again = (await ben.api("GET", `pcs/${pc}/saves`)).find((save: any) => save.label === "Before going back to before");
      await ben.api("POST", `pcs/${pc}/saves/${again.id}`, { label: "merged" });
      assert.equal(inside(pc, mixed), merged);
    });
    await step("a second comparison finds only what changed since", async () => {
      inside(branch, "echo branch2 > ~/only.txt; rm -r ~/new");
      const again = await ben.api("GET", `pcs/${branch}/merge`);
      assert.deepEqual(again.files.map((f: any) => `${f.path} ${f.action}`), ["/home/pc/new/a.txt delete", "/home/pc/only.txt change"], JSON.stringify(again.files));
      assert.deepEqual(again.programs, []);
    });
    await step("merge two copies with each other", async () => {
      second = (await ben.api("POST", `pcs/${pc}/branch`, { name: "Other" })).id;
      inside(second, "echo other > ~/other.txt");
      const there = await ben.api("GET", `pcs/${branch}/merge?into=${second}`);
      assert.deepEqual(there.files.map((f: any) => `${f.path} ${f.action}`), ["/home/pc/new/a.txt delete", "/home/pc/only.txt change"], JSON.stringify(there.files));
      const { undo } = await ben.api("POST", `pcs/${branch}/merge`, { id: there.id, choices: {} });
      assert.match(undo, /^\d+$/);
      assert.equal(inside(second, "cat ~/only.txt ~/other.txt"), "branch2\nother\n");
      const back = await ben.api("GET", `pcs/${second}/merge?into=${branch}`);
      assert.ok(back.files.some((f: any) => f.path === "/home/pc/other.txt" && f.action === "add"), JSON.stringify(back.files));
      assert.ok(!back.files.some((f: any) => f.path === "/home/pc/only.txt"), JSON.stringify(back.files));
      assert.equal((await ben.request("GET", `/api/pcs/${branch}/merge?into=${branch}`)).status, 409);
      await ben.api("DELETE", `pcs/${second}`);
      second = "";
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
      await ann.api("PATCH", `pcs/${pc}/rules`, { cpus: 2, memoryGb: 3 });
      const limits = () => execFileSync("docker", ["inspect", `cloudpc-${pc}`, "--format", "{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}"], { encoding: "utf8" }).trim();
      await until("the new limits", () => limits() === `${2e9} ${3 * 2 ** 30}`, 8000).catch(() => assert.fail(limits()));
    });
    await step("a friend turns the PC on without the host, once allowed", async () => {
      await ann.api("POST", `pcs/${pc}/off`);
      assert.equal((await ben.request("POST", `/api/pcs/${pc}/on`, {})).status, 403);
      ben.lost = "";
      ben.send({ t: "enter", pc, width: 1000, height: 700, phone: false });
      assert.match(await until("the answer", () => ben.lost), /Ask the host/);
      await ann.api("PATCH", `pcs/${pc}/rules`, { starts: [ann.state.people.find((p: any) => p.name === "Ben").id] });
      ann.socket.close();
      await ben.enter(pc, 1000, 700);
      assert.equal(ben.state.pcs.find((p: any) => p.id === pc).may.stop, true);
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
    await step("banned people are out at once", async () => {
      const id = ann.state.people.find((p: any) => p.name === "Ben").id;
      await ann.api("PATCH", `pcs/${pc}/people/${id}`, { banned: true });
      await until("the PC to disappear", () => !ben.state.pcs.length);
      assert.equal((await ben.request("GET", `/api/pcs/${pc}/link`)).status, 403);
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
      const path = (name: string) => `/api/pcs/${pc}/incoming/${name}?folder=&at=0&total=5000000`, part = Buffer.from(await pack([{ path: "broken.bin", file: new File([new Uint8Array(4_000_000)], "broken.bin") }]).arrayBuffer()).subarray(0, 300_000);
      await new Promise<void>((done) => {
        const upload = rawRequest(base + path("cut"), { method: "PUT", headers: { cookie: ben.cookie, "Content-Length": 5_000_000 } });
        upload.on("error", () => done());
        upload.write(part, () => setTimeout(() => upload.destroy(), 300));
      });
      assert.equal((await ben.request("PUT", path("stopped"), part as any)).status, 200);
      await until("the unfinished upload", () => /incoming/.test(inside(pc, "ls -A ~/.cache")), 5000);
      assert.equal((await ben.request("DELETE", path("stopped"))).status, 200);
      await wait(1200);
      assert.equal(inside(pc, "ls -A ~ ~/.cache | grep 'broken\\|incoming' || echo none"), "none\n");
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
  for (const id of [branch, second, opened, pc].filter(Boolean)) await host.pcs.remove(id).catch((problem) => console.log(problem.message));
  rmSync(data, { recursive: true, force: true });
  process.exit();
}
