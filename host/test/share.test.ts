// Tests showing the own computer: who sees it, who may control it and that it ends everywhere at once.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PACKET } from "../../shared/protocol.ts";
import type { Agent } from "../src/agent.ts";
import { createHost } from "../src/server.ts";
import { Store, type StoredPc } from "../src/store.ts";
import { Guest, until, wait } from "./guest.ts";

const folder = mkdtempSync(join(tmpdir(), "cloudpc-share-"));
const pc = (id: string): StoredPc => ({ id, name: id, root: id, parent: null, image: "x", token: "t", invite: `invite-${id}`, createdBy: "none", createdAt: 1 });
const store = new Store(folder);
store.state.pcs = { one: pc("one"), two: pc("two") };
const host = createHost(store);
let base = "";

async function person(name: string, isHost = false, room = "one") {
  const { person: known, cookie } = store.addPerson(name, isHost, isHost ? "" : room);
  const guest = new Guest(base), steps: any[] = [];
  guest.cookie = `cloudpc=${cookie}`;
  await guest.connect();
  guest.socket.on("message", (data: Buffer, binary: boolean) => {
    const message = binary ? null : JSON.parse(data.toString());
    if (message?.t === "steer") steps.push(message.act);
  });
  await until("the state", () => guest.state);
  return { id: known.id, guest, steps, say: (message: object) => guest.socket.send(JSON.stringify(message)) };
}

before(async () => {
  await new Promise<void>((done) => host.server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
  const agent = Object.assign(new EventEmitter(), { send: () => {}, call: async () => ({}), close: () => {} }) as unknown as Agent;
  Object.assign(host.pcs.live.get("one")!, { status: "on", agent });
  host.pcs.onAgent(store.state.pcs.one!, agent);
});
after(() => {
  host.server.close();
  rmSync(folder, { recursive: true, force: true });
  setImmediate(() => process.exit());
});

test("an own computer is shown, controlled only when allowed and gone after stopping", async () => {
  const ann = await person("Ann"), ben = await person("Ben"), eve = await person("Eve", false, "two");
  ann.say({ t: "share", pc: "one", title: "Whole screen", width: 1920, height: 1080, steer: true });
  const shown = await until("the new screen", () => ben.guest.state.pcs[0]?.screens.find((screen: any) => screen.own));
  assert.equal(shown.person, `pc-${ann.id}`);
  assert.equal(ben.guest.state.people.find((known: any) => known.id === shown.person).name, "Ann's PC");
  assert.equal(JSON.stringify(eve.guest.state).includes("Whole screen"), false);

  ben.say({ t: "codec", codec: "h264" });
  ben.say({ t: "view", pc: "one", screen: shown.screen });
  await until("entering", () => ben.guest.at?.screen === shown.screen);
  assert.deepEqual([ben.guest.at.width, ben.guest.at.height], [1920, 1080]);
  ann.guest.socket.send(Buffer.from([PACKET.h264, 1, 7, 7, 7]));
  await until("the picture", () => ben.guest.packets.some((packet) => packet.kind === PACKET.h264 && packet.key));

  ben.say({ t: "pointer", x: 960, y: 540, buttons: 1 });
  await wait(150);
  assert.deepEqual(ann.steps, []);
  ben.say({ t: "allow", person: ben.id, on: true });
  await wait(150);
  ben.say({ t: "key", sym: 97, down: true });
  await wait(150);
  assert.deepEqual(ann.steps, []);

  ann.say({ t: "allow", person: ben.id, on: true });
  await until("the permission", () => ben.guest.state.pcs[0].screens.find((screen: any) => screen.own)?.own.allowed.includes(ben.id));
  ben.say({ t: "pointer", x: 960, y: 540, buttons: 1 });
  ben.say({ t: "key", sym: 97, down: true });
  await until("the control", () => ann.steps.length >= 2);
  assert.deepEqual(ann.steps.slice(0, 2), [{ x: 0.5, y: 0.5, buttons: 1 }, { sym: 97, down: true }]);

  ann.say({ t: "mouse", x: 0, y: 0, down: false, caught: true });
  await until("a game holding the mouse", () => ben.guest.state.pcs[0].screens.find((screen: any) => screen.own)?.own.caught);
  ben.say({ t: "turn", dx: -12, dy: 7, buttons: 0 });
  await until("turning the view", () => ann.steps.some((act) => act.dx === -12 && act.dy === 7 && act.buttons === 0));
  ann.say({ t: "mouse", x: 0.5, y: 0.5, down: false, caught: false });
  await until("the free mouse", () => ben.guest.state.pcs[0].screens.find((screen: any) => screen.own)?.own.caught === false);

  ann.say({ t: "allow", person: ben.id, on: false });
  await until("letting go", () => ann.steps.some((act) => act.gone));
  const before = ann.steps.length;
  ben.say({ t: "pointer", x: 10, y: 10, buttons: 0 });
  await wait(150);
  assert.equal(ann.steps.length, before);

  ann.guest.socket.close();
  await until("the end", () => ben.guest.lost);
  await until("the row without it", () => !ben.guest.state.pcs[0].screens.some((screen: any) => screen.own));
});

test("only somebody invited can show a computer, and the host can close it", async () => {
  const eve = await person("Eve", false, "two"), ann = await person("Ann"), boss = await person("Boss", true);
  eve.say({ t: "share", pc: "one", title: "x", width: 100, height: 100, steer: true });
  assert.match(await until("the refusal", () => eve.guest.lost), /not invited/);
  ann.say({ t: "share", pc: "one", title: "x", width: 100, height: 100, steer: false });
  const shown = await until("the screen", () => boss.guest.state.pcs.find((known: any) => known.id === "one").screens.find((screen: any) => screen.own));
  await boss.guest.api("DELETE", `pcs/one/screens/${shown.screen}`);
  await until("the end", () => ann.guest.lost);
});

test("on a shared Windows PC the permission stays, but never grows from one window to everything", async () => {
  store.state.pcs.own = { ...pc("own"), own: true };
  host.pcs.live.set("own", { status: "off", note: "", agent: null });
  const boss = await person("Boss", true), ben = await person("Ben", false, "own");
  const show = async (whole: boolean) => {
    boss.say({ t: "share", pc: "own", title: String(whole), width: 100, height: 100, steer: true, whole });
    return (await until("the shown PC", () => ben.guest.state.pcs[0]?.screens.find((screen: any) => screen.own?.title === String(whole)))).own.allowed;
  };
  const allow = async (on: boolean) => {
    boss.say({ t: "allow", person: ben.id, on });
    await until("the change", () => ben.guest.state.pcs[0].screens[0]?.own.allowed.includes(ben.id) === on);
  };
  assert.deepEqual(await show(false), []);
  await allow(true);
  assert.deepEqual(await show(true), []);
  assert.deepEqual(await show(false), [ben.id]);
  await show(true);
  await allow(true);
  assert.deepEqual(await show(false), [ben.id]);
  assert.deepEqual(await show(true), [ben.id]);
  await allow(false);
  assert.deepEqual(await show(false), []);
});
