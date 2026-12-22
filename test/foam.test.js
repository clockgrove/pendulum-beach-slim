import test from "node:test";
import assert from "node:assert/strict";
import { conditions } from "../src/sea.js";
import { grid, Swash } from "../src/swash.js";

const { width, dx, dz, x0 } = grid;
const cell = (s, x, z) => Math.round((z - s.z0) / dz) * width + Math.round((x - x0) / dx);
const run = () => Swash.playback(conditions(new URLSearchParams()), 0);

test("White water forms at a bore and a rock face, rides up the beach and thins", () => {
  const s = run();
  const front = cell(s, -1.05, 2.6), rock = cell(s, -1.05, 3);
  const sand = cell(s, 1.35, 0);
  const { h, u, breaking, foam } = s.state;
  assert.ok(foam.every(x => x === 0));
  s.advanceTo(-2);
  assert.ok(breaking[front] > .1 && foam[front] > .4);
  s.advanceTo(-1);
  assert.ok(s.bed[rock + 1] - s.bed[rock] > h[rock] && u[rock] > .25);
  assert.ok(breaking[rock] < .03 && foam[rock] > .5, "impact away from a bore");
  assert.equal(foam[sand], 0);
  s.advanceTo(.5);
  assert.ok(u[sand] > .55 && breaking[sand] < .03 && foam[sand] > .16);
  s.snapshot();
  assert.equal(s.froth[4 * sand], foam[sand]);
  s.advanceTo(3);
  assert.ok(h[sand] > .004 && foam[sand] > .03 && foam[sand] < .09);
});

test("Stranded bubbles stay at the run-up maximum and fade through backwash and walking", () => {
  const s = run();
  const line = () => {
    s.snapshot();
    const i = 4 * cell(s, 1.95, 0);
    const strength = s.froth[i + 2];
    return { x: s.froth[i + 1] / strength, strength };
  };
  s.advanceTo(3.5);
  const peak = line();
  assert.ok(peak.x > 2.07 && peak.x < 2.09 && peak.strength > .35);
  const sand = cell(s, 1.95, 0);
  assert.ok(s.state.h[sand] > .004);
  s.advanceTo(4.5);
  assert.ok(s.state.h[sand] < .004);
  const strand = line();
  assert.ok(Math.abs(strand.x - peak.x) < .000001);
  assert.ok(strand.strength < peak.strength * .74 && strand.strength > peak.strength * .72);
  s.follow(2);
  assert.deepEqual(line(), strand);
  s.advanceTo(5.5);
  assert.ok(line().strength < .21 && Math.abs(line().x - peak.x) < .000001);
});
