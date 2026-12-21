import assert from "node:assert/strict";
import test from "node:test";
import { createQuality, estimateRefresh, TIERS } from "../src/quality.js";

const targetMs = 1000 / 60;

function run(quality, count, intervalMs, workMs) {
  for (let frame = 0; frame < count; frame++) quality.sample(intervalMs, workMs);
}

test("refresh calibration ignores startup stalls and targets the measured display", () => {
  const fast = estimateRefresh([0, 8.3, 8.4, 8.3, 8.3, 55, 8.4]);
  assert.equal(fast, 8.4);
  assert.equal(estimateRefresh([]), targetMs);
  const display120 = createQuality({ targetMs: fast });
  const display60 = createQuality({ targetMs });
  for (const display of [display120, display60]) run(display, 90, targetMs, 4);
  assert.equal(display120.index, 0);
  assert.equal(display60.index, 2);
});

test("sustained missed refreshes drive downshifts even when completed work is cheap", () => {
  const quality = createQuality({ targetMs });
  assert.equal(quality.index, TIERS.length - 1);
  quality.sample(500, 500);
  run(quality, 89, targetMs, 8);
  assert.equal(quality.index, 2);
  run(quality, 30, targetMs * 2, 5);
  assert.equal(quality.index, 1);
  run(quality, 90, targetMs * 2, 5);
  assert.equal(quality.index, 0);
  run(quality, 300, targetMs, 5);
  assert.equal(quality.index, 2);
});

test("a failed upgrade settles at the sustainable tier until load drops", () => {
  const quality = createQuality({ targetMs });
  const transitions = [];
  for (let frame = 0; frame < 12000; frame++) {
    const before = quality.index;
    const overloaded = before === 2;
    quality.sample(overloaded ? 2 * targetMs : targetMs, overloaded ? 21 : 9 + frame % 3);
    if (quality.index !== before) transitions.push(quality.index);
  }
  assert.deepEqual(transitions, [1, 2, 1]);
  run(quality, 300, targetMs, 6);
  assert.equal(quality.index, 2);
});

test("manual selection lasts until Auto resumes, and software stays on Low", () => {
  const quality = createQuality({ targetMs });
  quality.choose(1);
  assert.equal(quality.auto, false);
  run(quality, 300, targetMs * 2, 28);
  assert.equal(quality.index, 1);
  run(quality, 300, targetMs, 4);
  assert.equal(quality.index, 1);
  quality.choose(null);
  assert.equal(quality.auto, true);
  run(quality, 300, targetMs, 4);
  assert.equal(quality.index, 2);

  const software = createQuality({ targetMs, software: true });
  software.choose(2);
  run(software, 300, targetMs, 1);
  assert.equal(software.index, 0);
  assert.equal(software.auto, true);
});

test("a failed High probe expires after sustained headroom even without a 15% improvement", () => {
  for (const mediumMs of [9, 10]) {
    const quality = createQuality({ targetMs });
    run(quality, 30, targetMs * 2, 21);
    run(quality, 90, targetMs, 10);
    assert.equal(quality.index, 2);
    run(quality, 30, targetMs * 2, 21);
    assert.equal(quality.index, 1);
    for (let i = 0; i < 18000; i++) {
      quality.sample(targetMs, quality.index === 2 ? 16.2 : mediumMs);
      if (i === 299) assert.equal(quality.index, 1);
      if (i === 1199 && mediumMs === 9) assert.equal(quality.index, 2);
    }
    assert.equal(quality.index, 2);
  }
});

test("Auto follows a move between 120 and 60 Hz and resets old timing samples", () => {
  const fast = targetMs / 2;
  const quality = createQuality({ targetMs: fast });
  function ticks(count, intervalMs) {
    for (let i = 0; i < count; i++) {
      if (!quality.measureRefresh(intervalMs)) quality.sample(intervalMs, 4);
      assert.equal(quality.index, 2);
    }
  }
  ticks(15, fast);
  ticks(60, targetMs);
  ticks(60, fast);
  // On the faster display, submitting only every other tick misses deadlines.
  for (let i = 0; i < 60; i++) {
    assert.equal(quality.measureRefresh(fast), false);
    if (i % 2) quality.sample(targetMs, 4);
  }
  assert.equal(quality.index, 1);
});

test("missed animation ticks under load do not lower the refresh target or keep pausing draws", () => {
  const quality = createQuality({ targetMs });
  let paused = false;
  let pauses = 0;
  for (let i = 0; i < 300; i++) {
    paused = quality.measureRefresh(paused ? targetMs : targetMs * 2);
    if (paused) pauses++;
    else quality.sample(targetMs * 2, 4);
  }
  assert.equal(pauses, 8);
  assert.equal(quality.index, 0);
});
