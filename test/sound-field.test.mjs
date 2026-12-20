import assert from "node:assert/strict";
import test from "node:test";
import { soundSources } from "../src/sound-field.js";
import { createSwash } from "../src/swash.js";

const pose = { x: 2, y: 1.6, z: 7 };
const weather = { wind: 7, direction: 0 };

function patch(x, bed, water) {
  const field = {
    x, z: 12, spacing: 0.5, width: 2, height: 3,
    bed: new Float32Array(6), data: new Float32Array(24),
  };
  field.bed.fill(bed);
  field.data.set(water);
  return field;
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);
}

test("only the steep, advancing face of a foaming crest booms", () => {
  function boom({ foam = 1, speed = 1, depth = 0.5, ahead = 0.25 } = {}) {
    const field = patch(-3, -0.25, [depth, speed, 0, foam, ahead, 0, 0, 0]);
    return soundSources(field, weather, pose)[0];
  }
  const strong = boom();
  const strength = 0.5 * (0.5 - 0.05) * 0.25;
  near(strong.level, strength / (strength + 0.02));
  near(strong.x, -3);
  near(strong.y, 0.25);
  near(strong.z, 12);
  assert.ok(boom({ foam: 0.5 }).level < strong.level);
  assert.ok(boom({ speed: 0.5 }).level < strong.level);
  assert.equal(boom({ foam: 0 }).level, 0);
  assert.equal(boom({ speed: -1 }).level, 0);
  assert.equal(boom({ ahead: 0.5 }).level, 0);
  assert.equal(boom({ depth: 0.3125 }).level, 0);
});

test("shallow moving water hisses both ways and only retreat over the beach rattles", () => {
  function levels(u, v = 0, depth = 0.125, x = 2) {
    const field = patch(x, x * 0.055, [depth, u, v, 0]);
    return soundSources(field, weather, pose).slice(1, 3).map(sound => sound.level);
  }
  const [hiss, rattle] = levels(-1);
  const water = 0.25 * (1 - 0.1) ** 2;
  const stones = 0.25 * (1 - 0.15) ** 2;
  near(hiss, water / (water + 4));
  near(rattle, stones / (stones + 0.4));
  assert.deepEqual(levels(1), [hiss, 0]);
  assert.deepEqual(levels(0, 1), [hiss, 0]);
  assert.deepEqual(levels(-1, 0, 0.125, -1), [hiss, 0]);
  assert.deepEqual(levels(-0.0625), [0, 0]);
  assert.deepEqual(levels(-1, 0, 0.004), [0, 0]);
  assert.deepEqual(levels(-1, 0, 0.2), [0, 0]);
});

test("strip voices follow the weighted activity in the moving grid, including silent slots", () => {
  const field = patch(2, 0.125, [0.125, -1, 0, 0, 0.125, -1, 0, 0]);
  const sounds = soundSources(field, weather, pose);
  assert.deepEqual(sounds.map(s => s.kind), [
    "break", "wash", "pebbles", "break", "wash", "pebbles", "break", "wash", "pebbles", "wind",
  ]);
  near(sounds[1].x, 2.25);
  near(sounds[1].y, 0.25);
  near(sounds[2].y, 0.125);
  field.data[5] = -2;
  field.z += 9;
  const moved = soundSources(field, weather, pose);
  for (const i of [1, 2]) {
    assert.ok(moved[i].level > sounds[i].level);
    assert.ok(moved[i].x > 2.25 && moved[i].x < 2.5);
    near(moved[i].z, 21);
  }
  for (const { level, x, y, z } of moved.slice(3, 9)) {
    assert.equal(level, 0);
    assert.ok([x, y, z].every(Number.isFinite));
  }
});

test("the wind stays upwind of the viewer and tracks the weather down to calm", () => {
  const field = patch(1, 0, []);
  const wind = (speed, direction) => soundSources(field, { wind: speed, direction }, pose).at(-1);
  assert.deepEqual(wind(0, 0), { kind: "wind", level: 0, x: -2, y: 1.6, z: 7 });
  assert.equal(wind(7, 0).level, 7 / 30);
  const crosswind = wind(30, Math.PI / 2);
  assert.equal(crosswind.level, 1);
  near(crosswind.x, 2);
  near(crosswind.z, 3);
});

test("the seeded swell breaks, runs up, slows and rattles back before the next crest", () => {
  const { frame } = createSwash();
  function sample(time) {
    const field = frame(time);
    const [boom, wash, pebbles] = soundSources(field, weather, pose).slice(3, 6);
    const col = Math.round((3 - field.x) / field.spacing);
    const row = Math.round(-field.z / field.spacing);
    const i = 4 * (row * field.width + col);
    return { boom, wash, pebbles, depth: field.data[i], u: field.data[i + 1] };
  }
  const rise = sample(2.5);
  assert.ok(rise.depth > 0.01 && rise.u > 0.3);
  assert.ok(rise.boom.level > 0.5 && rise.boom.x < -3);
  assert.ok(rise.wash.level > 0.4 && rise.wash.x > 0);
  assert.equal(rise.pebbles.level, 0);

  const stall = sample(4);
  assert.ok(Math.abs(stall.u) < 0.1);
  assert.ok(stall.wash.level < rise.wash.level / 2);
  assert.ok(stall.pebbles.level < 0.01);
  assert.ok(stall.boom.x > rise.boom.x + 1);

  const retreat = sample(5);
  const pull = sample(6);
  assert.ok(pull.u < retreat.u && retreat.u < -0.15);
  assert.ok(pull.wash.level > retreat.wash.level && retreat.wash.level > stall.wash.level);
  assert.ok(pull.pebbles.level > retreat.pebbles.level && retreat.pebbles.level > 0.2);
  assert.ok(pull.pebbles.x > 0 && pull.pebbles.x < 3);

  const drained = sample(7);
  assert.ok(drained.depth < 0.005 && drained.boom.level < 0.05);
  const next = sample(8.5);
  assert.ok(next.boom.level > rise.boom.level && next.boom.x < rise.boom.x);
});

test("an offshore wind leaves the still swash silent", () => {
  const offshore = { wind: 15, direction: Math.PI };
  const field = createSwash(offshore).frame(0);
  const sounds = soundSources(field, offshore, pose);
  assert.ok(sounds.slice(0, 9).every(sound => sound.level === 0));
  assert.equal(sounds[9].level, 0.5);
  near(sounds[9].x, pose.x + 4);
});
