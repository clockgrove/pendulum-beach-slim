import test from "node:test";
import assert from "node:assert/strict";
import { conditions } from "../src/sea.js";
import { bedHeight } from "../src/terrain.js";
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

test("water balance and stable run-up to backwash across the weather range", () => {
  const peaks = [];
  for (const wind of [...Array(26).keys(), .5, 6.25, 24.99]) {
    const s = new Swash(weather(wind), 0, -7);
    const initial = volume(s);
    let height = 0, speed = 0, foam = 0, reach = -Infinity;
    let positive = false, reversal = false;
    for (let tick = 0; tick < 52; tick++) {
      s.advance(.25);
      const { h, u, v, breaking } = s.state;
      assert.ok(Math.abs(volume(s) - initial - s.exchange) < 1e-8, 'volume at wind ' + wind);
      for (let i = 0; i < h.length; i++) {
        if (!(h[i] >= 0 && h[i] < 2 && Math.abs(u[i]) < 6 && Math.abs(v[i]) < 6 &&
              breaking[i] >= 0 && breaking[i] <= 1)) {
          assert.fail(`unstable at wind ${wind}, t=${s.time}, cell ${i}`);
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
    assert.ok(reversal, 'no reversal at wind ' + wind);
    peaks[wind] = { height, speed, foam, reach };
  }
  for (const key of ['height', 'speed', 'foam', 'reach']) {
    assert.ok(peaks[0][key] < peaks[6][key] && peaks[6][key] < peaks[25][key], key);
  }
});
