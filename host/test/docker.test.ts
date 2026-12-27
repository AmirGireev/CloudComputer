// Tests that Docker opens only when a Linux PC needs it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SetupState } from "../src/setup.ts";

function pretend(...answers: ("off" | "starting" | "ready" | "missing")[]) {
  const setup = new SetupState(), seen = { opened: 0, told: 0 };
  setup.check = async () => void (setup.state = { ...setup.state, docker: answers.shift() ?? setup.state.docker });
  setup.wake = () => {
    seen.opened++;
    (setup as unknown as { wokenAt: number }).wokenAt = 1;
    setup.state = { ...setup.state, docker: "starting" };
  };
  return { setup, seen, need: (background = false) => setup.need(() => void seen.told++, background) };
}

test("a running Docker is used as it is", async () => {
  const { seen, need } = pretend("ready");
  await need();
  assert.deepEqual(seen, { opened: 0, told: 0 });
});

test("a closed Docker is opened and waited for", async () => {
  const { seen, need } = pretend("off", "ready");
  await need();
  assert.deepEqual(seen, { opened: 1, told: 1 });
});

test("background work opens it once, a person always", async () => {
  const { seen, need } = pretend("off", "ready", "off", "off", "ready");
  await need(true);
  await assert.rejects(need(true), /not running/);
  await need();
  assert.equal(seen.opened, 2);
});

test("a missing Docker and quitting end the waiting", async () => {
  await assert.rejects(pretend("missing").need(), /need Docker Desktop/);
  const { setup, need } = pretend("off", "starting");
  setup.end();
  await assert.rejects(need(), /not running/);
});
