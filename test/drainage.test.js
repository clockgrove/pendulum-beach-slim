import test from "node:test";
import assert from "node:assert/strict";
import { conditions } from "../src/sea.js";
import { Swash, grid } from "../src/swash.js";

test("a receding sheet leaves six seconds of bed moisture and a new bore renews it", () => {
  const s = Swash.playback(conditions(new URLSearchParams()), -8);
  const cell = (x, z) => Math.round((z - s.z0) / grid.dz) * grid.width +
    Math.round((x - grid.x0) / grid.dx);
  const sand = cell(2.55, -8.6);
  const returnWash = cell(1.8, 0);
  const high = cell(5.1, -8.6);
  const uploaded = i => s.upload[8 * grid.width * grid.rows + i];

  s.advanceTo(0);
  s.snapshot();
  assert.equal(uploaded(sand), 0);
  s.advanceTo(8);
  s.snapshot();
  assert.ok(s.state.h[sand] > .004);
  assert.equal(uploaded(sand), 1);
  assert.equal(uploaded(high), 0);

  s.advanceTo(10);
  s.snapshot();
  assert.ok(s.state.h[sand] < .004);
  const fresh = uploaded(sand);
  assert.ok(fresh > .9 && fresh < 1);
  s.advanceTo(11.37);
  s.advanceTo(13);
  s.snapshot();
  assert.ok(Math.abs(uploaded(sand) - (fresh - .5)) < 1e-6);
  assert.ok(uploaded(returnWash) > 0 && uploaded(returnWash) < .5);

  // Walk far enough to evict the original domain, then replay it paused.
  const before = s.moisture.slice();
  s.follow(24);
  s.follow(-8);
  s.snapshot();
  assert.ok(before.every((value, i) => value === uploaded(i)));

  s.advanceTo(16);
  s.snapshot();
  assert.equal(uploaded(sand), 0);
  assert.equal(uploaded(high), 0);
  assert.ok(s.state.h[returnWash] > .004);
  assert.equal(uploaded(returnWash), 1);
});
