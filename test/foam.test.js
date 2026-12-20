import assert from "node:assert/strict";
import test from "node:test";
import { createSwash } from "../src/swash.js";
import { cell, edge } from "./swash-edge.js";

test("water hitting the reef entrains new air below the breaking threshold", () => {
  const { frame } = createSwash();
  const field = frame(28 / 60);
  const { width, data, bed } = field;
  const i = cell(field, -3.4, -5.4);
  const incoming = Math.max(...[i, i - 1, i + 1, i - width, i + width].map(j => data[4 * j + 3]));
  assert.ok(bed[i + 1] > bed[i] + 0.15 && data[4 * i + 1] > 0.5);
  frame(29 / 60);
  assert.ok(data[4 * i] + 1.39 * bed[i] < 0);
  assert.ok(data[4 * i + 3] > incoming + 0.04);
});

test("foam thins and stretches as the sheet carries it up the beach and back", () => {
  const { frame } = createSwash();
  const field = frame(0.5);
  const { data, history, spacing } = field;
  const i = 4 * cell(field, 2, 0);
  const fresh = data[i + 3];
  const [x, z] = history.slice(i, i + 2);
  assert.ok(fresh > 0.2 && data[i + 1] > 1 && data[i + 2] < 0);
  frame(2);
  assert.ok(history[i] > x + 0.7 && history[i + 1] < z - 0.1);
  assert.ok(data[i + 3] > 0.05 && data[i + 3] < fresh / 2);
  // Subtracting displacement from position samples a shorter span of
  // material than the physical distance between the two cells.
  const span = spacing - (history[i + 4] - history[i]);
  assert.ok(span > 0 && span < 0.6 * spacing);
  frame(4);
  frame(5);
  const high = history[i];
  frame(7);
  assert.ok(data[i + 1] < -0.4 && history[i] < high - 0.3);
});

test("backwash exposes a fading line fixed at the furthest 5 mm contour", () => {
  const { frame } = createSwash();
  const field = frame(2);
  const { x, data, history } = field;
  const line = 4 * cell(field, 3.6, 0);
  assert.equal(history[line + 3], 0);
  let peak = x;
  for (let tick = 121; tick <= 300; tick++) {
    frame(tick / 60);
    peak = Math.max(peak, edge(field, 0, true));
  }
  const reach = history[line + 2];
  const strength = history[line + 3];
  assert.ok(peak > 3.5 && Math.abs(peak - reach) < 0.001 && strength > 0.3);
  frame(6.5);
  frame(8);
  assert.ok(data[line] < 0.002);
  assert.equal(history[line + 2], reach);
  assert.ok(history[line + 3] > 0 && history[line + 3] < strength * 0.65);
});

test("a seek, frozen round trip and live walk keep history registered to world space", () => {
  const { frame } = createSwash();
  const field = frame(3);
  frame(5);
  const original = field.history.slice();
  frame(5, 2, true);
  frame(5, 0, true);
  assert.deepEqual(field.history, original);
  const resumed = frame(5.02).history.slice();
  frame(2);
  frame(4);
  frame(5);
  assert.deepEqual(field.history, original);
  const uninterrupted = frame(5.02).history;
  for (let i = 3; i < resumed.length; i += 4 * field.width) {
    assert.ok(Math.abs(resumed[i] - uninterrupted[i]) < 0.001);
  }
  const i = 4 * cell(field, 3, 0);
  const here = uninterrupted.slice(i, i + 4);
  frame(5.02, 2);
  const j = 4 * cell(field, 3, 0);
  assert.notEqual(i, j);
  assert.deepEqual(field.history.slice(j, j + 4), here);
});
