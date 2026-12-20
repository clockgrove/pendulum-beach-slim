import assert from "node:assert/strict";
import test from "node:test";
import { createSwash } from "../src/swash.js";

function cell({ width, x, z, spacing }, px, pz) {
  return Math.round((px - x) / spacing) + width * Math.round((pz - z) / spacing);
}

test("a retreating 4 mm sheet leaves four seconds of wetness until the next wash", () => {
  const { frame } = createSwash();
  const field = frame(0);
  const { wetness, data, width, height } = field;
  assert.ok(wetness instanceof Float32Array);
  assert.equal(wetness.length, width * height);
  const high = cell(field, 3.6, 0);
  const low = cell(field, 2.6, 0);
  const untouched = cell(field, 3.8, 0);
  assert.equal(wetness[high], 0);

  frame(2);
  frame(4);
  assert.ok(data[4 * high] >= 0.004);
  assert.equal(wetness[high], 1);
  assert.equal(wetness[untouched], 0);

  // Measure exposure from the solved depth, including ticks between draws.
  let lastContact;
  for (let tick = 241; tick <= 360; tick++) {
    frame((tick + 0.5) / 60);
    if (data[4 * high] >= 0.004) lastContact = tick;
  }
  assert.ok(lastContact > 300 && lastContact < 360);
  for (const elapsed of [60, 120, 180, 240]) {
    assert.equal(frame((lastContact + elapsed + 0.5) / 60).wetness, wetness);
    assert.ok(data[4 * high] < 0.004);
    assert.equal(wetness[high], 1 - elapsed / 240);
    assert.equal(wetness[untouched], 0);
  }
  frame(11);
  assert.ok(data[4 * low] < 0.004 && wetness[low] > 0 && wetness[low] < 1);
  frame(12);
  assert.ok(data[4 * low] >= 0.004);
  assert.equal(wetness[low], 1);
});

test("wetness follows the bed through live shifts, frozen walks and seeks", () => {
  const { frame } = createSwash();
  const field = frame(7);
  const origin = field.wetness.slice();
  const sample = origin[cell(field, 3.4, 0)];
  assert.ok(sample > 0 && sample < 1);
  frame(7, 2);
  assert.equal(field.wetness[cell(field, 3.4, 0)], sample);
  frame(4);
  frame(7);
  assert.deepEqual(field.wetness, origin);
  frame(7, 14, true);
  assert.notDeepEqual(field.wetness, origin);
  frame(7, 0, true);
  assert.deepEqual(field.wetness, origin);
});
