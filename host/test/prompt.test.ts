// Checks that a video header gets the note that no picture has to wait, and that nothing else changes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { prompt } from "../../web/src/prompt.ts";

const bytes = (text: string) => Uint8Array.from(text.split(" ").map((byte) => parseInt(byte, 16)));
const card = bytes("00 00 00 01 09 10 00 00 00 01 67 42 c0 28 95 90 05 40 5d e4 9b 01 6a 02 02 02 80 00 01 f4 00 00 ea 60 42 00 00 00 01 68 cb 8f 20 00 00 00 01 65 b8 04 09 f1 18 90");

test("the header of a graphics card gets the note once", () => {
  const better = prompt(card), text = Buffer.from(better).toString("hex");
  assert.ok(better.length > card.length);
  assert.ok(text.startsWith("0000000109100000000167" + "42c028959005405de49b016a02020280"));
  assert.ok(text.endsWith("0000000168cb8f200000000165b80409f11890"));
  assert.deepEqual(prompt(better), better);
});

test("a stream without a header and a broken one stay as they are", () => {
  const picture = bytes("00 00 00 01 41 9a 02 03"), broken = bytes("00 00 00 01 67 42 c0 28 00 00 00 01 68 cb");
  assert.equal(prompt(picture), picture);
  assert.equal(prompt(broken), broken);
});
