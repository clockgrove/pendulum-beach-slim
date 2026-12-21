import assert from "node:assert/strict";
import test from "node:test";
import { createCamera, sceneOptions } from "../src/camera.js";

test("the default view stands at the wash and crouching preserves the view direction", () => {
  const camera = createCamera();
  assert.deepEqual(camera.pose, { yaw: 0, pitch: 0, along: 0, heightM: 1.65 });
  camera.look(0.4, -0.3);
  assert.equal(camera.toggleStance(), true);
  assert.deepEqual(camera.pose, { yaw: 0.4, pitch: -0.3, along: 0, heightM: 0.14 });
  assert.equal(camera.toggleStance(), false);
  assert.equal(camera.pose.heightM, 1.65);
});

test("look stays upright and walking follows the shore regardless of heading", () => {
  const camera = createCamera();
  camera.look(Math.PI, 6);
  assert.ok(camera.pose.pitch > 0 && camera.pose.pitch < Math.PI / 2);
  camera.held.add("w");
  camera.held.add("forward");
  camera.advance(0.05);
  assert.ok(Math.abs(camera.pose.along - 0.08) < 1e-6);
  camera.held.add("arrowdown");
  camera.advance(0.05);
  camera.held.clear();
  camera.held.add("back");
  camera.advance(0.05);
  assert.equal(camera.pose.along, 0);
  camera.look(0, -20);
  assert.ok(camera.pose.pitch < 0 && camera.pose.pitch > -Math.PI / 2);
});

test("a stalled frame limits movement and clearing inputs stops both turning and walking", () => {
  const camera = createCamera();
  for (const key of ["arrowup", "arrowleft", "i"]) camera.held.add(key);
  camera.advance(5);
  const after = { ...camera.pose };
  assert.ok(after.along > 0 && after.along < 0.2);
  assert.ok(after.yaw < 0 && after.pitch > 0);
  camera.held.clear();
  camera.advance(0.05);
  assert.deepEqual(camera.pose, after);
});

test("a live view has a stable seed and accepts zero and fractional capture times", () => {
  assert.deepEqual(sceneOptions(""), { time: null, seed: 1, tier: null });
  assert.deepEqual(sceneOptions("?t=0&seed=0&tier=Medium"), { time: 0, seed: 0, tier: 1 });
  assert.deepEqual(sceneOptions("?t=0.03333&seed=-7&tier=high"), { time: 0.03333, seed: -7, tier: 2 });
  assert.deepEqual(sceneOptions("?tier=low&seed=15"), { time: null, seed: 15, tier: 0 });
});

test("malformed or empty settings fall back independently", () => {
  for (const query of ["?t=&seed=+&tier=auto", "?t=Infinity&seed=1.2&tier=other", "?t=3s&seed=no"]) {
    assert.deepEqual(sceneOptions(query), sceneOptions(""));
  }
  assert.deepEqual(sceneOptions("?t=1e99&seed=5"), { time: null, seed: 5, tier: null });
});
