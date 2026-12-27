// Tests which programs others can hear when the own computer is shown.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pickSounds, type Program } from "../../app/pick.ts";

const known = new Map<number, Program>(Object.entries({
  1: ["explorer.exe", 0], 10: ["game.exe", 1], 11: ["sound.exe", 10], 20: ["discord.exe", 1], 21: ["discord.exe", 20], 22: ["started.exe", 20],
  30: ["cloud-pc.exe", 1], 31: ["cloud-pc.exe", 30], 40: ["ms-teams.exe", 1], 41: ["msedgewebview2.exe", 40], 50: ["other.exe", 1], 51: ["msedgewebview2.exe", 50],
}).map(([id, [name, parent]]) => [Number(id), { name: name as string, parent: parent as number }]));
const heard = (...sounding: number[]) => pickSounds(known, new Set(sounding), 30);

test("programs are heard, calls and Cloud-PC itself are not", () => {
  assert.deepEqual(heard(10, 20, 21, 30, 31, 40, 41), [10]);
  assert.deepEqual(heard(22, 51, 99), [22, 51]);
});

test("nothing is recorded twice or together with a call", () => {
  assert.deepEqual(heard(10, 11), [10]);
  assert.deepEqual(heard(1, 10), [10]);
});
