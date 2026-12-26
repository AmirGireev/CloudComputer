// Tests how each AI is asked, stopped and paid, with pretend AI services and a pretend PC.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import type { Agent } from "../src/agent.ts";
import { costOf } from "../src/ai/brain.ts";
import { claude as provider } from "../src/ai/claude.ts";
import { Helpers } from "../src/helper.ts";

const KEY = "sk-ant-test-0000000000", GPT = "sk-proj-test-0000000000", GOOGLE = "google-test-0000000000";
type Reply = Record<string, unknown> | "wait";
let replies: Reply[] = [], asked: any[] = [], done: any[] = [], inputs: any[] = [], broken = "";

const claude = createServer(async (request, response) => {
  let text = "";
  for await (const part of request) text += part;
  response.setHeader("Content-Type", "application/json");
  if (![`Bearer ${KEY}`, `Bearer ${GPT}`].includes(request.headers.authorization!) && request.headers["x-goog-api-key"] !== GOOGLE) return void response.writeHead(401).end('{"type":"error","error":{"type":"authentication_error","message":"no"}}');
  if (/^\/v1(beta)?\/models/.test(request.url!)) return void response.end('{"data":[],"has_more":false}');
  asked.push(JSON.parse(text));
  const reply = replies.shift()!;
  if (reply === "wait") return;
  if (!request.url!.startsWith("/v1/messages")) return void response.end(JSON.stringify(reply));
  response.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "x", stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 100 }, ...reply }));
});
const agent = {
  send: () => {},
  call: async (message: any) => {
    sent.push(message);
    done.push(message.op === "run" ? message.command : message.name);
    if (message.op === "act" && message.name !== "screenshot") inputs.push(JSON.parse(JSON.stringify(message.input)));
    if (message.name === broken) throw new Error("it broke");
    return message.name === "screenshot" ? { image: "AAAA" } : { text: "OK" };
  },
} as unknown as Agent;
let points: unknown[][] = [], sent: any[] = [];
const desk = {
  open: async () => ({ agent, screen: 3 }), seat: () => ({ agent, screen: 5, part: 1, width: 2560, height: 1600 }),
  point: (...point: unknown[]) => void points.push(point), unpoint: () => {},
};
const act = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, toolset_name: "computer", input });
const say = (text: string): Reply => ({ content: [{ type: "text", text }], stop_reason: "end_turn" });
let helpers: Helpers;

before(() => new Promise<void>((ready) => claude.listen(0, "127.0.0.1", ready)));
after(() => {
  claude.close();
  claude.closeAllConnections();
});
beforeEach(async () => {
  [replies, asked, done, inputs, broken, points, sent] = [[], [], [], [], "", [], []];
  const address = `http://127.0.0.1:${(claude.address() as AddressInfo).port}`;
  helpers = new Helpers(desk, { claude: address, openai: address, gemini: address });
});

async function finished(person = "ann") {
  for (let i = 0; i < 400 && helpers.view(person)!.status === "working"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(helpers.view(person)!.status, "idle");
  return helpers.view(person)!;
}

test("a wrong key is refused and a right key is never shown", async () => {
  await assert.rejects(helpers.setKey("ann", "claude", "hello"), /sk-ant-/);
  await assert.rejects(helpers.setKey("ann", "claude", "sk-ant-wrong-000000"), /did not accept/);
  assert.equal(helpers.view("ann"), null);
  await helpers.setKey("ann", "claude", KEY);
  assert.equal(JSON.stringify(helpers.view("ann")).includes("sk-ant"), false);
  assert.equal(helpers.view("bob"), null);
  assert.throws(() => helpers.start("bob", "Bob", "pc", "hi"), /key first/);
});

test("actions run in order and Claude sees the screen afterwards", async () => {
  await helpers.setKey("ann", "claude", KEY);
  replies = [
    { content: [act("a", "left_click", { coordinate: [5, 6] }), act("b", "type", { text: "hey" })], stop_reason: "tool_use" },
    { content: [{ type: "tool_use", id: "c", name: "run_command", input: { command: "ls" } }], stop_reason: "tool_use" },
    say("Done."),
  ];
  helpers.start("ann", "Ann", "pc", "Say hey");
  const view = await finished();
  assert.deepEqual(done, ["screenshot", "left_click", "type", "screenshot", "ls"]);
  const results = asked[1].messages[2].content;
  assert.deepEqual(results.map((r: any) => [r.tool_use_id, r.toolset_name]), [["a", "computer"], ["b", "computer"]]);
  assert.equal(results[1].content[1].type, "image");
  assert.equal(asked[2].messages[4].content[0].toolset_name, undefined);
  assert.equal(view.notes.at(-1)!.text, "Done.");
  assert.ok(Math.abs(view.spent - 3 * (1000 * 0.1 + 100 * 0.5) / 1e6) < 1e-9);
});

test("after a failed action the rest of the group is not carried out", async () => {
  await helpers.setKey("ann", "claude", KEY);
  broken = "left_click";
  replies = [{ content: [act("a", "left_click", { coordinate: [5, 6] }), act("b", "type", { text: "hey" })], stop_reason: "tool_use" }, say("It failed.")];
  helpers.start("ann", "Ann", "pc", "Say hey");
  await finished();
  assert.equal(done.includes("type"), false);
  const results = asked[1].messages[2].content;
  assert.deepEqual(results.map((r: any) => r.is_error), [true, true]);
  assert.equal(results[1].content, "Not executed: an earlier computer action in this turn failed.");
});

test("a follow-up continues the same conversation", async () => {
  await helpers.setKey("ann", "claude", KEY);
  replies = [say("Which file?"), say("Done.")];
  helpers.start("ann", "Ann", "pc", "Open the file");
  await finished();
  helpers.start("ann", "Ann", "pc", "The first one");
  await finished();
  assert.equal(asked[1].messages.length, 3);
  assert.deepEqual(asked[1].messages[0], asked[0].messages[0]);
});

test("Claude stops at the cost limit and when it is told to", async () => {
  await helpers.setKey("ann", "claude", KEY);
  helpers.change("ann", "claude-sonnet-5-6", 0.05);
  replies = [{ content: [act("a", "wait", { duration: 1 })], stop_reason: "tool_use", usage: { input_tokens: 50_000, output_tokens: 10 } }, say("never")];
  helpers.start("ann", "Ann", "pc", "Go");
  assert.match((await finished()).notes.at(-1)!.text, /cost limit/);
  assert.equal(asked.length, 1);
  assert.throws(() => helpers.start("ann", "Ann", "pc", "Go on"), /limit is reached/);
  helpers.change("ann", "claude-haiku-5-5", 5);
  replies = ["wait"];
  helpers.start("ann", "Ann", "pc", "Go on");
  while (asked.length < 2) await new Promise((r) => setTimeout(r, 10));
  helpers.stop("ann");
  assert.equal((await finished()).notes.at(-1)!.text, "Stopped.");
});

test("long prompts cost more on Haiku", () => {
  const usage = { input: 0, read: 0, written: 0, output: 0 }, haiku = provider.models[0]!;
  assert.ok(Math.abs(costOf(haiku, { ...usage, input: 100_000 }) - 0.01) < 1e-9);
  assert.ok(Math.abs(costOf(haiku, { ...usage, input: 200_000 }) - 0.1) < 1e-9);
});

test("a key only works with the AI it belongs to", async () => {
  await assert.rejects(helpers.setKey("ann", "openai", KEY), /not look like a key from OpenAI/);
  await assert.rejects(helpers.setKey("ann", "constructor", KEY), /Choose who/);
  await assert.rejects(helpers.setKey("ann", "gemini", "wrong-key-0000000000000"), /Google did not accept/);
});

test("ChatGPT can click, type, run commands and gets a picture after every screen action", async () => {
  await helpers.setKey("ann", "openai", GPT);
  const usage = { input_tokens: 1000, input_tokens_details: { cached_tokens: 400 }, output_tokens: 100 };
  replies = [
    { status: "completed", usage, output: [{ type: "reasoning", id: "r", encrypted_content: "x" }, { type: "computer_call", call_id: "a", pending_safety_checks: [], actions: [
      { type: "click", button: "left", x: 5, y: 6, keys: ["CTRL"] }, { type: "type", text: "hey" }, { type: "keypress", keys: ["CTRL", "ARROWUP"] }, { type: "scroll", x: 1, y: 2, scroll_x: 0, scroll_y: -300 }] }] },
    { status: "completed", usage, output: [{ type: "function_call", call_id: "b", name: "run_command", arguments: '{"command":"ls"}' }] },
    { status: "completed", usage, output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Done." }] }] },
  ];
  helpers.start("ann", "Ann", "pc", "Say hey");
  const view = await finished();
  assert.deepEqual(done, ["screenshot", "left_click", "type", "key", "scroll", "screenshot", "ls"]);
  assert.deepEqual(inputs, [{ coordinate: [5, 6], text: "ctrl" }, { text: "hey" }, { text: "ctrl+up" }, { coordinate: [1, 2], scroll_direction: "up", scroll_amount: 3 }]);
  assert.equal(asked[0].store, false);
  assert.deepEqual(asked[1].input.map((item: any) => item.type ?? item.role), ["user", "reasoning", "computer_call", "computer_call_output"]);
  assert.match(asked[1].input[3].output.image_url, /^data:image\/jpeg;base64,AAAA$/);
  assert.equal(asked[2].input.at(-1).output, "OK");
  assert.equal(view.notes.at(-1)!.text, "Done.");
  assert.ok(Math.abs(view.spent - 3 * (600 * 0.1 + 400 * 0.01 + 100 * 0.5) / 1e6) < 1e-9);
});

test("Gemini's places are turned into pixels", async () => {
  await helpers.setKey("ann", "gemini", GOOGLE);
  const usage = { total_input_tokens: 1000, total_output_tokens: 50, total_thought_tokens: 50, total_cached_tokens: 0 };
  replies = [
    { status: "requires_action", usage, steps: [{ type: "thought", signature: "s" }, { type: "function_call", id: "a", name: "click", arguments: { x: 500, y: 999, intent: "open" } }, { type: "function_call", id: "b", name: "type", arguments: { text: "hey", press_enter: true } }] },
    { status: "requires_action", usage, steps: [{ type: "function_call", id: "c", name: "run_command", arguments: { command: "ls" } }] },
    { status: "completed", usage, steps: [{ type: "model_output", content: [{ type: "text", text: "Done." }] }] },
  ];
  helpers.start("ann", "Ann", "pc", "Say hey");
  const view = await finished();
  assert.deepEqual(done, ["screenshot", "left_click", "type", "key", "screenshot", "ls"]);
  assert.deepEqual(inputs[0], { coordinate: [640, 799] });
  assert.deepEqual(asked[1].input.map((step: any) => step.type), ["user_input", "thought", "function_call", "function_call", "function_result", "function_result"]);
  assert.equal(asked[1].input[5].result[1].data, "AAAA");
  assert.equal(view.notes.at(-1)!.text, "Done.");
  assert.ok(Math.abs(view.spent - 3 * (1000 * 0.3 + 100 * 2.5) / 1e6) < 1e-9);
});

test("a step that needs a person's yes is never carried out", async () => {
  await helpers.setKey("ann", "gemini", GOOGLE);
  replies = [{ status: "requires_action", steps: [{ type: "function_call", id: "a", name: "click", arguments: { x: 1, y: 1, safety_decision: { decision: "require_confirmation", explanation: "This buys something." } } }] }];
  helpers.start("ann", "Ann", "pc", "Buy it");
  assert.match((await finished()).notes.at(-1)!.text, /This buys something/);
  await helpers.setKey("ann", "openai", GPT);
  replies = [{ status: "completed", output: [{ type: "computer_call", call_id: "a", actions: [{ type: "click", button: "left", x: 1, y: 1 }], pending_safety_checks: [{ id: "s", message: "This sends something." }] }] }];
  helpers.start("ann", "Ann", "pc", "Send it");
  assert.match((await finished()).notes.at(-1)!.text, /This sends something/);
  assert.deepEqual(inputs, []);
});

test("the AI works on the screen of the person when they want it", async () => {
  await helpers.setKey("ann", "claude", KEY);
  replies.push({ content: [act("a", "left_click", { coordinate: [100, 50] })], stop_reason: "tool_use" }, say("Done"));
  helpers.start("ann", "Ann", "pc", "Click there", 1);
  assert.equal((await finished()).mine, true);
  assert.deepEqual(points[0], ["pc", 5, "ai-ann", 200, 100, true, 1]);
  assert.ok(sent.every((message) => message.screen === 5 && message.part === 1 && message.size[0] === 1280));
  assert.match(JSON.stringify(asked.at(-1)), /at the same time as they do/);
});
