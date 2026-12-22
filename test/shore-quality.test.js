import test from "node:test";
import assert from "node:assert/strict";
import { Quality, displayInterval, isSoftware, tiers } from "../src/quality.js";

function drive(q, ms, frames) {
  for (let i = 0; i < frames; i++) q.sample(ms);
}

test("unloaded refresh wins over stalls and sustained overload at 60 and 120 Hz", () => {
  for (const hz of [60, 120]) {
    const dt = 1000 / hz;
    const q = new Quality(displayInterval([0, dt, 2*dt, 6*dt, 7*dt]), false);
    assert.ok(Math.abs(q.interval - dt) < 0.001);
    assert.equal(q.tier, 2);
    drive(q, dt, hz * 3);
    q.sample(4 * dt);
    drive(q, dt, hz * 2);
    assert.equal(q.tier, 2);
    drive(q, 2 * dt, hz + 2);
    assert.equal(q.tier, 1);
    drive(q, 2 * dt, hz);
    assert.equal(q.tier, 0);
    drive(q, dt, hz * 41);
    assert.equal(q.tier, 2);
  }
});

test("failed promotion backs off instead of alternating between tiers", () => {
  const q = new Quality(10, false);
  drive(q, 20, 100);
  assert.equal(q.tier, 1);
  drive(q, 10, 1000);
  assert.equal(q.tier, 2);
  drive(q, 20, 100);
  assert.equal(q.tier, 1);
  drive(q, 10, 1500);
  assert.equal(q.tier, 1);
  drive(q, 10, 500);
  assert.equal(q.tier, 2);
});

test("manual scale persists until auto, software never leaves Low", () => {
  const q = new Quality(16, false);
  assert.deepEqual(tiers.map(t => t.scale), [0.5, 0.75, 1]);
  q.choose("1");
  drive(q, 32, 300);
  drive(q, 16, 3000);
  assert.equal(q.tier, 1);
  assert.equal(q.automatic, false);
  q.choose("auto");
  assert.equal(q.automatic, true);
  assert.equal(q.tier, 2);
  for (const adapter of [{isFallbackAdapter:true}, {info:{isFallbackAdapter:true}},
    {info:{description:"SwiftShader Device"}}, {info:{architecture:"llvmpipe"}}]) {
    const soft = new Quality(16, isSoftware(adapter));
    soft.choose("2");
    drive(soft, 16, 3000);
    assert.equal(soft.tier, 0);
  }
  assert.equal(isSoftware({info:{vendor:"nvidia"}}), false);
});

test("mild jitter holds steady and repeated missed refreshes step down", () => {
  const q = new Quality(1000 / 90, false);
  for (let i = 0; i < 450; i++) q.sample(q.interval + Math.sin(i));
  assert.equal(q.tier, 2);
  for (let i = 0; i < 230; i++) q.sample(q.interval * (i % 5 === 0 ? 2 : 1));
  assert.equal(q.tier, 1);
  q.restart();
  drive(q, q.interval * 2, 45);
  assert.equal(q.tier, 1);
});
