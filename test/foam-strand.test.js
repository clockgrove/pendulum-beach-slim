import assert from "node:assert/strict";
import test from "node:test";
import { createSwash } from "../src/swash.js";
import { cell } from "./swash-edge.js";

test("a shorter run-up leaves the exposed high-water line fading until rewet", () => {
  const { frame } = createSwash();
  const field = frame(471 / 60);
  const { data, history } = field;
  const i = 4 * cell(field, 3.4, -3.4);
  const reach = history[i + 2];
  let strength = history[i + 3];
  assert.ok(reach > 3.45 && reach < 3.46 && strength > 0.21);
  // At tick 472 the smaller run-up advances a full cell from its low point.
  for (let tick = 472; tick <= 510; tick++) {
    frame((tick + 0.5) / 60);
    strength = Math.fround(strength * (1 - 1 / 300));
    assert.ok(data[i] < 0.005);
    assert.equal(history[i + 2], reach);
    assert.equal(history[i + 3], strength);
  }
  frame(545 / 60);
  assert.ok(data[i + 4] > 0.005);
  assert.equal(history[i + 3], 0);
});

test("successive retreats can leave two distinct lines on the same row", () => {
  const { frame } = createSwash();
  frame(11);
  frame(13);
  const field = frame(15);
  const { history } = field;
  for (const px of [1.4, 3.4]) {
    const i = 4 * cell(field, px, 7);
    assert.ok(Math.abs(history[i + 2] - px) < 0.03);
    assert.ok(history[i + 3] > 0.15);
  }
});
