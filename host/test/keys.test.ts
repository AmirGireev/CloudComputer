// Tests that a guest's typing becomes real keys on Windows, so that games react to it.
import assert from "node:assert/strict";
import { test } from "node:test";

const skip = process.platform !== "win32";
const { keyOf } = skip ? ({} as typeof import("../../app/keys.ts")) : await import("../../app/keys.ts");
const sym = (char: string) => char.charCodeAt(0), SHIFT = 0xa0, CONTROL = 0xa2;

test("letters and space are real keys with their place on the keyboard", { skip }, () => {
  for (const [char, scan] of [["e", 0x12], ["r", 0x13], [" ", 0x39]] as const) assert.deepEqual(keyOf(sym(char), [], false), { code: char.toUpperCase().charCodeAt(0), scan, far: false });
});

test("shift, control and caps lock keep the key and the text right", { skip }, () => {
  assert.equal(keyOf(sym("E"), [SHIFT], false)?.code, 0x45);
  assert.equal(keyOf(sym("E"), [], true)?.code, 0x45);
  assert.equal(keyOf(sym("c"), [CONTROL], false)?.code, 0x43);
  assert.equal(keyOf(sym("E"), [], false), null);
  assert.equal(keyOf(sym("e"), [], true), null);
});

test("arrows, shift, function keys and the number pad", { skip }, () => {
  assert.deepEqual(keyOf(0xff52, [], false), { code: 0x26, scan: 0x48, far: true });
  assert.deepEqual(keyOf(0xffe1, [], false), { code: 0xa0, scan: 0x2a, far: false });
  assert.deepEqual(keyOf(0xffbe, [], false), { code: 0x70, scan: 0x3b, far: false });
  assert.deepEqual(keyOf(0xffb5, [], false), { code: 0x65, scan: 0x4c, far: false });
});

test("signs without a key of their own go in as text", { skip }, () => {
  for (const char of ["你", "😀"]) assert.equal(keyOf(0x01000000 + char.codePointAt(0)!, [], false), null);
});
