import test from "node:test";
import assert from "node:assert/strict";
import { conditions } from "../src/sea.js";
import { bedHeight, rocksNear } from "../src/terrain.js";
import { eyeHeight, views } from "../src/views.js";
import { Swash, grid } from "../src/swash.js";

const { dx, dz, x0, width, rows } = grid;
const weather = (wind, direction = 8) => conditions(new URLSearchParams({ wind, direction }));
const cell = (s, x, z) => Math.round((z - s.z0) / dz) * width + Math.round((x - x0) / dx);
const volume = s => s.state.h.reduce((sum, h) => sum + h, 0) * dx * dz;

test("offshore waves leave the lake at rest, including dry steps and walking overlap", () => {
  const s = new Swash(weather(25, 180));
  const before = s.state.h.slice();
  s.advance(.5);
  assert.ok(s.state.h.every((h, i) => Math.abs(h - before[i]) < 1e-12));
  assert.ok(s.state.u.every(u => Math.abs(u) < 1e-12));
  assert.ok(s.state.v.every(v => Math.abs(v) < 1e-12));
  assert.ok(s.state.breaking.every(b => b === 0));
  assert.equal(s.bed[cell(s, 0, 0)], bedHeight(x0 + 63 * dx, 0));
  const old = s.state.h[cell(s, -3, 0)];
  for (const z of [2, -3]) {
    s.follow(z);
    assert.equal(s.state.h[cell(s, -3, 0)], old);
  }
});

test("the interleaved renderer and audio frame follows breaking water in world metres", () => {
  const s = new Swash(weather(6), 0, -7);
  const data = s.snapshot();
  assert.equal(data.length, width * rows * 4);
  s.advance(5);
  assert.equal(s.snapshot(), data);
  const i = cell(s, -1.05, 2.6);
  const { h, u, v, breaking } = s.state;
  assert.ok(h[i] > .05 && u[i] > .3 && v[i] < 0 && breaking[i] > .1);
  assert.deepEqual(data.slice(i * 4, i * 4 + 4), Float32Array.of(h[i], u[i], v[i], breaking[i]));
  const old = data.slice(i * 4, i * 4 + 4);
  s.follow(3);
  const moved = cell(s, -1.05, 2.6) * 4;
  assert.notEqual(moved, i * 4);
  assert.deepEqual(s.snapshot().slice(moved, moved + 4), old);
});

test("the bore splits, stalls uphill, then drains down sand and over a stone lip", () => {
  const s = new Swash(weather(6), 0, -7);
  const sand = cell(s, 1.8, 0), lip = cell(s, -1.8, 5.8);
  s.advance(6);
  assert.equal(s.state.h[sand], 0);
  assert.equal(s.state.h[cell(s, -.75, 3)], 0);
  assert.ok(s.state.v[cell(s, -1.05, 2.8)] < -.02);
  assert.ok(s.state.v[cell(s, -1.05, 3.4)] > .1);
  s.advance(3);
  assert.ok(s.state.h[sand] > .01 && s.state.u[sand] > .25);
  assert.ok(s.state.h[cell(s, 2.25, .4)] < .004);
  assert.ok(s.state.h[cell(s, 2.25, 1.6)] > .004);
  s.advance(1.5);
  assert.ok(s.state.h[sand] > .005 && Math.abs(s.state.u[sand]) < .04);
  s.advance(1);
  assert.ok(s.bed[lip] > .05 && s.bed[lip] - s.bed[lip - 1] > .05);
  assert.ok(s.state.h[lip] > .01 && s.state.u[lip] < -.2);
  assert.ok(s.state.u[sand] < -.06 && s.state.h[sand] < .004);
});

test("paused walking restores the breaking sheet on newly exposed rows", () => {
  const s = new Swash(weather(6), 0, -7);
  s.advance(9);
  const before = s.snapshot().slice();
  assert.ok(s.state.h[cell(s, 1.8, 0)] > .01);
  for (const z of [20, -40]) {
    s.follow(z);
    s.advance(0);
    assert.ok(Math.abs(s.state.u[cell(s, -6, z)]) > .001);
    s.follow(0);
    s.advance(0);
    assert.ok(s.snapshot().every((value, i) => value === before[i]), "return from " + z);
  }
});

test("oblique swash crosses both former reflecting joins at the centred run-up", () => {
  const sea = weather(6, 45);
  const walk = Swash.playback(sea, 0);
  walk.advanceTo(.75);
  const edge = (s, z) => {
    const start = cell(s, x0, z);
    const row = s.state.h.subarray(start, start + width);
    return row.findLastIndex(depth => depth >= .004);
  };
  for (const z of [16, -16]) {
    const centred = Swash.playback(sea, z);
    centred.advanceTo(.75);
    walk.follow(z);
    for (const row of [z - dz, z]) {
      assert.equal(edge(walk, row), edge(centred, row));
      if (z === 16) assert.equal(edge(walk, row), Math.round((.6 - x0) / dx));
    }
    const before = walk.snapshot().slice(width * 4);
    walk.follow(z + dz);
    const moved = walk.snapshot();
    assert.ok(before.every((value, i) => value === moved[i]));
  }
});

test("walking batches replay and exposes fully evolved water within the approach", () => {
  const sea = weather(6);
  const s = Swash.playback(sea, 0);
  // Calibrate on the same machine with a full replay. No walking frame
  // may spend even a tenth of that time on a step, tick and snapshot.
  const start = performance.now();
  s.advanceTo(8);
  const limit = (performance.now() - start) / 10;
  function frame(z, seconds, dt) {
    const before = performance.now();
    s.follow(z, dt);
    s.advanceTo(seconds);
    s.snapshot();
    const elapsed = performance.now() - before;
    assert.ok(elapsed < limit, elapsed + " ms at z=" + z + ", limit " + limit);
    assert.equal(s.z0, (Math.round(z / dz) - rows / 2) * dz);
  }
  frame(.2, 8 + 1 / 60, 1 / 60);
  // Cross into the next solution at the fastest permitted walk and
  // largest display interval, then reverse with the clock frozen.
  for (let i = 1; i <= 75; i++) frame(.2 + i * .16, 8 + i / 10, .1);
  const expected = Swash.playback(sea, 12.2);
  expected.advanceTo(15.5);
  assert.ok(Math.abs(expected.state.u[cell(expected, -6, 27)]) > .001);
  const data = expected.snapshot();
  assert.ok(s.snapshot().every((value, i) => value === data[i]));
  for (let i = 1; i <= 130; i++) frame(12.2 - i * .16, 15.5, .1);
});

test("live and paused walks expose identical water after 180 steps", () => {
  const sea = weather(6);
  const live = Swash.playback(sea, 0);
  live.advanceTo(0);
  const paused = Swash.playback(sea, 0);
  paused.advanceTo(18);
  for (let i = 1; i <= 180; i++) {
    live.follow(i * .16, .1);
    live.advanceTo(i / 10);
    paused.follow(i * .16, .1);
  }
  const z = (Math.round(28.8 / dz) - rows / 2) * dz;
  assert.equal(live.z0, z);
  assert.equal(paused.z0, z);
  const shore = cell(live, x0, 25.4);
  const edge = s => s.state.h.subarray(shore, shore + width).findLastIndex(h => h >= .004);
  assert.equal(edge(live), edge(paused));
  const expected = paused.snapshot();
  assert.ok(live.snapshot().every((value, i) => value === expected[i]));
});

test("swash and foam walks keep the eye above rendered rocks", () => {
  const { swash, foam } = views;
  assert.equal(eyeHeight(swash, .22, swash.z, rocksNear(0)), bedHeight(swash.x, swash.z) + .22);
  assert.equal(eyeHeight(foam, 1.65, foam.z, rocksNear(0)), foam.y);

  // Thirteen forward clicks in the crouched view reach the outcrop at z=4.54.
  const along = swash.z + 6.5;
  const rocks = rocksNear(4);
  const outcrop = rocks.find(r => r.x === swash.x && r.z === 4.54);
  assert.ok(eyeHeight(swash, .22, along, rocks) > outcrop.top);

  for (const preset of [swash, foam]) {
    for (let i = -400; i <= 400; i++) {
      const z = i / 20;
      const nearby = rocksNear(Math.round(z / 4) * 4);
      const eye = eyeHeight(preset, .22, z, nearby);
      for (const r of nearby) {
        const r2 = ((preset.x - r.x) / r.rx) ** 2 + ((z - r.z) / r.rz) ** 2;
        if (r2 >= 1) continue;
        const top = r.base + r.height * (.36 + .64 * Math.sqrt(1 - r2));
        assert.ok(eye >= top + .22 - 1e-12, `eye intersects rock at ${preset.x}, ${z}`);
      }
    }
  }
});

test("rapid forward steps keep the displayed eye with the prepared water", () => {
  const s = Swash.playback(weather(6), 0);
  s.advanceTo(2);
  assert.equal(s.follow(.03, 1 / 60), .03);
  let requested = 0, displayed = .03, held = false;
  for (let i = 0; i < 300; i++) {
    if (i < 90 && i % 2 === 0) requested += .5;
    const accepted = s.follow(requested, 1 / 60);
    if (accepted !== requested) {
      held = true;
      assert.equal(accepted, displayed);
    }
    assert.equal(s.z0, (Math.round(accepted / dz) - rows / 2) * dz);
    displayed = accepted;
  }
  assert.ok(held);
  assert.equal(displayed, 22.5);
  assert.equal(s.time, 2);
});

test("external boundary flow balances every strip including the hand-off", () => {
  for (const z of [0, 12]) {
    const s = Swash.playback(weather(25, 45), z);
    const initial = s.state.h.slice();
    s.advanceTo(6);
    // Integrate raw face discharges independently of the aggregate
    // exchange. Check every prefix so errors cannot cancel further on.
    let change = 0, incoming = s.lateral[0];
    for (let j = 0; j < rows; j++) {
      incoming += s.sea[j];
      for (let i = j * width; i < (j + 1) * width; i++) {
        change += (s.state.h[i] - initial[i]) * dx * dz;
      }
      const external = incoming - s.lateral[j + 1];
      assert.ok(Math.abs(change - external) < 1e-8, 'boundary ' + j + ' at z=' + z);
    }
  }
});

test("mesh elevation and slopes follow the water spilling over the stone lip", () => {
  const s = new Swash(weather(6), 0, -7);
  s.advance(11.5);
  s.snapshot();
  const lip = cell(s, -1.8, 5.8);
  const eta = i => s.bed[i] + s.state.h[i];
  const offset = s.frame.length + 4 * lip;
  assert.deepEqual(s.upload.slice(offset, offset + 4), Float32Array.of(
    eta(lip), (eta(lip + 1) - eta(lip - 1)) / (2 * dx),
    (eta(lip + width) - eta(lip - width)) / (2 * dz), s.state.breaking[lip]));
  assert.ok(s.upload[offset] > s.upload[offset - 4] && s.state.u[lip] < -.2);
});

test("bookmark replay matches uneven live frames at the wet edge after 18 seconds", () => {
  const live = Swash.playback(weather(6), 0);
  live.advanceTo(0);
  for (let frame = 1; frame <= 18 * 73; frame++) live.advanceTo(frame / 73);
  const paused = Swash.playback(weather(6), 0, 18);
  paused.advanceTo(18);
  const edge = cell(live, 2.25, 3);
  assert.ok(live.state.h[edge] > .001 && live.state.h[edge] < .002);
  assert.equal(paused.state.h[edge], live.state.h[edge]);
  const before = live.snapshot();
  assert.ok(paused.snapshot().every((value, i) => value === before[i]));
});

test("water balance and stable run-up to backwash across the weather range", () => {
  const peaks = [];
  const cases = [...Array(26).keys(), .5, 6.25, 24.99].map(wind => [wind, 8]);
  for (const direction of [45, -55, 90, -90]) {
    for (const wind of [0, 6, 25]) cases.push([wind, direction]);
  }
  for (const [wind, direction] of cases) {
    const label = wind + " m/s at " + direction + "°";
    const s = new Swash(weather(wind, direction), 0, -7);
    if (direction === 90) assert.equal(s.modes.filter(m => m.kx > 0).length, 3);
    const initial = volume(s);
    let height = 0, speed = 0, foam = 0, reach = -Infinity;
    let positive = false, reversal = false;
    for (let tick = 0; tick < 52; tick++) {
      s.advance(.25);
      const { h, u, v, breaking } = s.state;
      assert.ok(Math.abs(volume(s) - initial - s.exchange) < 1e-8, 'volume at wind ' + label);
      for (let i = 0; i < h.length; i++) {
        if (!(h[i] >= 0 && h[i] < 2 && Math.abs(u[i]) < 6 && Math.abs(v[i]) < 6 &&
              breaking[i] >= 0 && breaking[i] <= 1)) {
          assert.fail(`unstable at wind ${label}, t=${s.time}, cell ${i}`);
        }
      }
      const shore = cell(s, 0, 0);
      height = Math.max(height, h[shore]);
      speed = Math.max(speed, u[shore]);
      foam = Math.max(foam, breaking[shore]);
      if (u[shore] > .04) positive = true;
      if (positive && u[shore] < -.04) reversal = true;
      for (let i = shore; i < shore + width - shore % width; i++) {
        if (h[i] >= .004) reach = Math.max(reach, (i - shore) * dx);
      }
    }
    assert.ok(reversal, 'no reversal at wind ' + label);
    if (direction === 8) peaks[wind] = { height, speed, foam, reach };
  }
  for (const key of ['height', 'speed', 'foam', 'reach']) {
    assert.ok(peaks[0][key] < peaks[6][key] && peaks[6][key] < peaks[25][key], key);
  }
});
