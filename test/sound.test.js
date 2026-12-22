import test from "node:test";
import assert from "node:assert/strict";
import { conditions } from "../src/sea.js";
import { soundFrame } from "../src/sound.js";
import { Swash, grid } from "../src/swash.js";

const eye = { x: .38, y: 1.65, z: 0, yaw: 0, pitch: 0 };
const weather = conditions(new URLSearchParams());
const levels = frame => Object.values(frame).map(s => Math.round(1000 * s.level));

test("break, wash, stones and wind follow a simulated run-up and backwash", () => {
  const water = Swash.playback(weather, eye.z);
  const sand = Math.round(-water.z0 / grid.dz) * grid.width + Math.round((1.8 - grid.x0) / grid.dx);
  function at(t) {
    water.advanceTo(t);
    water.snapshot();
    return soundFrame(water, eye, weather);
  }

  assert.deepEqual(levels(at(-7)), [0, 0, 0, 240]);
  const front = at(-2);
  assert.deepEqual(levels(front), [21, 0, 0, 240]);
  const rush = at(0);
  assert.deepEqual(levels(rush), [739, 693, 0, 240]);
  assert.ok(rush.breaker.position[0] < -5);
  const uphill = at(2);
  assert.ok(water.state.u[sand] > .25);
  assert.deepEqual(levels(uphill), [515, 369, 78, 240]);
  assert.ok(uphill.breaker.position[0] > rush.breaker.position[0]);
  assert.ok(uphill.wash.position[0] > rush.wash.position[0]);

  // Drainage begins further downhill while the tip is still advancing.
  assert.ok(uphill.stones.position[0] < uphill.wash.position[0]);
  const turn = at(3.5);
  assert.ok(Math.abs(water.state.u[sand]) < .04);
  assert.deepEqual(levels(turn), [314, 427, 651, 240]);
  const back = at(4.5);
  assert.ok(water.state.u[sand] < -.06);
  assert.deepEqual(levels(back), [731, 424, 529, 240]);
  assert.ok(back.stones.position[0] > uphill.stones.position[0]);
  assert.ok(back.breaker.position[2] < 0 && rush.breaker.position[2] > 0);

  const reverse = soundFrame(water, { ...eye, yaw: Math.PI, y: .22 }, weather);
  for (const [name, { level, position: [x, y, z] }] of Object.entries(back)) {
    const voice = reverse[name];
    assert.equal(voice.level, level);
    assert.ok(Math.abs(voice.position[0] + x) < 1e-6, name);
    assert.ok(Math.abs(voice.position[2] + z) < 1e-6, name);
    assert.ok(Math.abs(voice.position[1] - y - (name === "wind" ? 0 : 1.43)) < 1e-6, name);
  }
});

test("wind can fall still or change speed and bearing without advancing the sea", () => {
  const water = new Swash(weather);
  water.snapshot();
  const air = (wind, direction) => soundFrame(water, eye,
    conditions(new URLSearchParams({ wind, direction }))).wind;
  assert.equal(air(0, 0).level, 0);
  assert.equal(air(10, 0).level, .4);
  assert.equal(air(10, 0).position[0], -4);
  assert.equal(air(25, 90).level, 1);
  assert.equal(air(25, 90).position[2], -4);
});
