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

test("sustained tier-dependent load stops promotions until capacity improves", () => {
  const dt = 1000 / 60;
  for (const sustainable of [1, 0]) {
    const q = new Quality(dt, false);
    const changes = [];
    for (let ticks = 0; ticks < 60 * 600;) {
      const before = q.tier;
      const cost = before > sustainable ? 2 : 1;
      if (q.sample(cost * dt)) q.recalibrate([0, dt, 2 * dt, 3 * dt]);
      ticks += cost;
      if (before !== q.tier) changes.push(q.tier);
      if (ticks === 60 * 120) q.restart();
    }
    assert.deepEqual(changes, sustainable === 1 ? [1, 2, 1, 2, 1] : [1, 0, 1, 0, 1, 0]);
    assert.equal(q.tier, sustainable);

    // Vsync still reports 60 fps. Only the GPU completion time improves.
    for (let i = 0; i < 60; i++) {
      q.recordCost(12 + i % 3);
      drive(q, dt, 15);
    }
    assert.equal(q.tier, sustainable);
    for (let i = 0; i < 24; i++) {
      q.recordCost(6);
      drive(q, dt, 15);
    }
    assert.equal(q.tier, sustainable + 1);
    drive(q, dt, 60 * 10);
    assert.equal(q.tier, 2);
  }
});

test("modest sustained GPU speedups reopen a blocked promotion once", () => {
  const dt = 1000 / 60;
  const q = new Quality(dt, false);
  function render(seconds, high, medium) {
    const changes = [];
    for (let ticks = 0; ticks < seconds * 60;) {
      const before = q.tier;
      const cost = before === 2 ? high : medium;
      const refreshes = Math.ceil(cost / dt);
      if (q.sample(refreshes * dt)) q.recalibrate([0, dt, 2 * dt, 3 * dt]);
      ticks += refreshes;
      if (before === q.tier && ticks % 15 === 0) q.recordCost(cost);
      if (q.tier !== before) changes.push(q.tier);
    }
    return changes;
  }

  assert.deepEqual(render(60, 18, 10), [1, 2, 1, 2, 1]);
  assert.deepEqual(render(3, 14.4, 8), []); // One fast batch is transient.
  assert.deepEqual(render(30, 18, 10), []);
  assert.deepEqual(render(120, 14.4, 8), [2]);
  assert.equal(q.tier, 2);

  q.choose("auto");
  render(60, 18, 10);
  assert.deepEqual(render(120, 18, 8), [2, 1]); // The probe failed.
  assert.deepEqual(render(60, 16, 7.5), [2]);
});

test("display switches recalibrate against unloaded frames before lowering quality", () => {
  const q = new Quality(1000 / 120, false);
  function render(hz, unloadedHz) {
    let checks = 0;
    for (let i = 0; i < hz * 10; i++) {
      if (q.sample(1000 / hz)) {
        checks++;
        q.recalibrate(Array.from({ length: 7 }, (_, j) => j * 1000 / unloadedHz));
      }
      if (hz === unloadedHz) assert.equal(q.tier, 2);
    }
    return checks;
  }
  assert.equal(render(120, 120), 0);
  q.restart();
  assert.equal(render(60, 60), 1);
  assert.ok(Math.abs(q.interval - 1000 / 60) < 0.001);
  assert.equal(q.tier, 2);
  assert.equal(render(120, 120), 1);
  assert.ok(Math.abs(q.interval - 1000 / 120) < 0.001);
  assert.equal(q.tier, 2);

  // The same 60 fps under load on the faster display really is overload.
  assert.equal(render(60, 120), 1);
  assert.ok(Math.abs(q.interval - 1000 / 120) < 0.001);
  assert.equal(q.tier, 0);
  for (let i = 0; i < 60 * 10; i++) {
    if (q.sample(1000 / 60)) q.recalibrate([0, 16.7, 33.3, 50]);
  }
  assert.equal(q.tier, 2);
  q.choose("1");
  q.recalibrate([0, 8.3, 16.7, 25]);
  assert.equal(q.tier, 1);
  assert.equal(q.automatic, false);
});

test("persistent 60 fps reveals a switch from an overloaded 120 Hz display to 60 Hz", () => {
  const q = new Quality(1000 / 120, false);
  const checks = [];
  for (let frame = 1; frame <= 122 * 60; frame++) {
    if (q.sample(1000 / 60)) {
      checks.push(frame / 60);
      const dt = 1000 / (frame <= 120 ? 120 : 60);
      q.recalibrate(Array.from({ length: 7 }, (_, i) => i * dt));
    }
    if (frame === 120) assert.equal(q.tier, 1);
    if (frame >= 16 * 60) assert.equal(q.tier, 2);
  }
  assert.deepEqual(checks, [1, 16]);
  assert.ok(Math.abs(q.interval - 1000 / 60) < 0.001);
});
