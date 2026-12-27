// Tests telling a game that holds the mouse from a video or text field that only hides the pointer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { catcher, type Look } from "../../app/caught.ts";

const play = (steps: [number, Partial<Look>][]) => {
  const look = catcher();
  return steps.map(([at, now]) => look({ hidden: false, caged: false, moved: false, ...now }, 1000 + at));
};

test("a game that hides the pointer and keeps it inside holds the mouse", () => {
  assert.deepEqual(play([[0, {}], [16, { hidden: true, caged: true }], [100, { hidden: true, caged: true }], [220, { hidden: true, caged: true }]]), [false, false, false, true]);
});

test("a game without a cage holds it once moving does not bring the pointer back", () => {
  assert.deepEqual(play([[0, { hidden: true }], [900, { hidden: true }], [950, { hidden: true, moved: true }], [1160, { hidden: true }]]), [false, false, false, true]);
});

test("a video that shows the pointer again when it moves does not hold it", () => {
  assert.deepEqual(play([[0, { hidden: true }], [900, { hidden: true, moved: true }], [930, {}], [2000, {}]]), [false, false, false, false]);
});

test("opening a menu lets go, a short flicker does not", () => {
  const caught = { hidden: true, caged: true };
  assert.deepEqual(play([[0, caught], [200, caught], [216, {}], [232, caught], [248, {}], [360, {}]]), [false, true, true, true, true, false]);
});
