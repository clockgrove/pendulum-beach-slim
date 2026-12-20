import assert from "node:assert/strict";
import test from "node:test";
import {
  QualityController,
  displayPeriod,
  isSoftwareAdapter,
} from "../src/quality.js";

function frames(controller, count, ms) {
  for (let i = 0; i < count; i++) controller.sample(ms);
}

test("the same 60 fps meets a 60 Hz budget but misses a 120 Hz budget", () => {
  const slow = new QualityController({ software: false, targetMs: 1000 / 60 });
  const fast = new QualityController({ software: false, targetMs: 1000 / 120 });
  for (const controller of [slow, fast]) {
    assert.equal(controller.automatic, true);
    assert.equal(controller.tier, "high");
    frames(controller, 120, 1000 / 60);
  }
  assert.equal(slow.tier, "high");
  assert.equal(fast.tier, "medium");
  frames(fast, 120, 1000 / 60);
  assert.equal(fast.tier, "low");
  frames(fast, 360, 1000 / 120);
  assert.equal(fast.tier, "medium");
  frames(fast, 360, 1000 / 120);
  assert.equal(fast.tier, "high");
});

test("a failed upshift backs off on a vsync-limited tier and later recovers", () => {
  const quality = new QualityController({ software: false, targetMs: 10 });
  const changes = [];
  for (let second = 1; second <= 40; second++) {
    const tier = quality.tier;
    frames(quality, 100, tier === "high" ? 11 : 10);
    if (tier !== quality.tier) changes.push([second, quality.tier]);
  }
  assert.deepEqual(changes, [
    [1, "medium"],
    [4, "high"],
    [5, "medium"],
    [17, "high"],
    [18, "medium"],
  ]);
  frames(quality, 2600, 10);
  assert.equal(quality.tier, "high");
  frames(quality, 1200, 10);
  assert.equal(quality.tier, "high");
});

test("interruptions, isolated stalls and small fluctuations do not flip tiers", () => {
  const quality = new QualityController({ software: false, targetMs: 10 });
  frames(quality, 90, 20);
  quality.sample(1500);
  quality.sample(200);
  frames(quality, 99, 10);
  assert.equal(quality.tier, "high");
  frames(quality, 100, 10.6);
  assert.equal(quality.tier, "medium");
  for (let i = 0; i < 5000; i++) {
    quality.sample(i % 2 ? 10.2 : 10.4);
    assert.equal(quality.tier, "medium");
  }
});

test("a manual choice lasts until automatic selection resumes", () => {
  const quality = new QualityController({ software: false, targetMs: 10 });
  quality.select("medium");
  assert.equal(quality.automatic, false);
  frames(quality, 1000, 20);
  assert.equal(quality.tier, "medium");
  quality.select("auto");
  assert.equal(quality.automatic, true);
  frames(quality, 100, 20);
  assert.equal(quality.tier, "low");
});

test("fallback and known software adapters stay low even after a manual override", () => {
  assert.equal(
    isSoftwareAdapter({ vendor: "intel", architecture: "xe" }),
    false,
  );
  for (const info of [
    { isFallbackAdapter: true },
    { architecture: "swiftshader" },
    { description: "Mesa llvmpipe (LLVM)" },
    { device: "Microsoft Basic Render Driver" },
    { vendor: "WARP" },
  ]) {
    assert.equal(isSoftwareAdapter(info), true);
    const quality = new QualityController({
      software: isSoftwareAdapter(info),
      targetMs: 10,
    });
    frames(quality, 2000, 10);
    assert.equal(quality.tier, "low");
    quality.select("high");
    assert.equal(quality.tier, "low");
  }
});

test("slow software and manual draws still report live frame times", () => {
  for (const software of [true, false]) {
    const quality = new QualityController({ software, targetMs: 10 });
    if (!software) quality.select("high");
    assert.equal(quality.sample(200), undefined);
    assert.equal(quality.sample(0), undefined);
    assert.equal(quality.sample(1000), 1000);
    assert.equal(quality.sample(1500), 1500);
    assert.equal(quality.tier, software ? "low" : "high");
    assert.equal(quality.needsCalibration, false);
  }
});

test("timing windows contain only frames from the displayed tier", () => {
  const quality = new QualityController({ software: false, targetMs: 10 });
  frames(quality, 99, 20);
  assert.equal(quality.sample(20), undefined);
  assert.equal(quality.tier, "medium");
  frames(quality, 38, 10);
  assert.equal(quality.sample(10), undefined);
  assert.equal(quality.sample(10), 10);

  frames(quality, 30, 10);
  quality.select("low");
  frames(quality, 14, 25);
  assert.equal(quality.sample(25), undefined);
  quality.select("auto");
  assert.equal(quality.sample(25), 25);
});

test("recurring stalls cost missed refreshes within and across windows", () => {
  const targetMs = 1000 / 60;
  for (const spacing of [30, 60]) {
    const quality = new QualityController({ software: false, targetMs });
    let mediumFrames = 0;
    for (let i = 1; i <= 1200; i++) {
      const stall = quality.tier === "high" && i % spacing === 0;
      quality.sample(stall ? 150 : targetMs);
      assert.equal(quality.needsCalibration, false);
      if (i === 2 * spacing) assert.equal(quality.tier, "medium");
      assert.notEqual(quality.tier, "low");
      if (quality.tier === "medium") mediumFrames++;
    }
    assert.ok(mediumFrames >= 900);
  }
});

test("a stall is isolated again after time, interruption, mode or tier change", () => {
  for (const reset of ["time", "interruption", "mode", "tier"]) {
    const quality = new QualityController({ software: false, targetMs: 10 });
    frames(quality, 99, 10);
    quality.sample(200);
    assert.equal(quality.tier, "high");
    if (reset === "time") frames(quality, 200, 10);
    if (reset === "interruption") quality.sample(1000);
    if (reset === "mode") {
      quality.select("high");
      quality.select("auto");
    }
    if (reset === "tier") frames(quality, 100, 20);
    quality.sample(200);
    frames(quality, 99, 10);
    assert.equal(quality.tier, reset === "tier" ? "medium" : "high");
  }
});

test("display period ignores delays at both ends of the sample", async () => {
  const timestamps = [0, 100, 110, 120, 130, 140, 150, 160, 170, 270];
  const display = await displayPeriod((callback) =>
    callback(timestamps.shift()),
  );
  assert.equal(display.targetMs, 10);
});

async function measure(quality, interval) {
  assert.equal(quality.needsCalibration, true);
  let now = 0;
  const display = await displayPeriod((callback) => {
    now += interval;
    callback(now);
  });
  assert.equal(display.now, now);
  return quality.recalibrate(display.targetMs);
}

test("Auto settles on Medium when High misses alternate 120 Hz refreshes after 60 Hz", async () => {
  const slow = 1000 / 60;
  const fast = 1000 / 120;
  const quality = new QualityController({ software: false, targetMs: slow });
  frames(quality, 60, slow);
  let changed = false;
  for (let i = 0; i < 7200; i++) {
    quality.sample(quality.tier === "high" && i % 2 ? slow : fast);
    if (quality.needsCalibration && (await measure(quality, fast))) {
      changed = true;
    }
    if (i >= 6000) assert.equal(quality.tier, "medium");
  }
  assert.equal(changed, true);
});

test("unloaded cadence confirms both slower and faster displays", async () => {
  const slow = 1000 / 60;
  const fast = 1000 / 120;
  const quality = new QualityController({ software: false, targetMs: fast });
  for (const interval of [slow, fast]) {
    frames(quality, 12, interval);
    assert.equal(await measure(quality, interval), true);
    frames(quality, 240, interval);
    assert.equal(quality.needsCalibration, false);
    assert.equal(quality.tier, "high");
  }
  let probes = 0;
  for (let i = 0; i < 1200; i++) {
    quality.sample(slow);
    if (quality.needsCalibration) {
      assert.equal(await measure(quality, fast), false);
      probes++;
    }
  }
  assert.equal(quality.tier, "low");
  assert.equal(probes, 1);
});

test("a display change resets timing, load and failed upshift delays", async () => {
  const quality = new QualityController({ software: false, targetMs: 10 });
  frames(quality, 100, 20);
  frames(quality, 300, 10);
  assert.equal(quality.tier, "high");
  frames(quality, 100, 20);
  assert.equal(quality.tier, "medium");
  frames(quality, 12, 20);
  assert.equal(await measure(quality, 20), true);
  for (let i = 0; i < 19; i++) assert.equal(quality.sample(20), undefined);
  assert.equal(quality.sample(20), 20);
  frames(quality, 129, 20);
  assert.equal(quality.tier, "medium");
  quality.sample(20);
  assert.equal(quality.tier, "high");
});

test("interruptions and manual selection discard a pending calibration", () => {
  const quality = new QualityController({ software: false, targetMs: 10 });
  frames(quality, 12, 20);
  assert.equal(quality.needsCalibration, true);
  quality.sample(0);
  assert.equal(quality.recalibrate(20), false);
  frames(quality, 12, 20);
  assert.equal(quality.needsCalibration, true);
  quality.select("medium");
  assert.equal(quality.recalibrate(20), false);
  frames(quality, 100, 20);
  assert.equal(quality.needsCalibration, false);
});

test("frozen Auto immediately restores the adapter's starting tier", () => {
  for (const software of [true, false]) {
    const quality = new QualityController({
      software,
      targetMs: 10,
      frozen: true,
    });
    quality.select("low");
    assert.equal(quality.tier, "low");
    quality.select("auto");
    assert.equal(quality.automatic, true);
    assert.equal(quality.tier, software ? "low" : "high");
  }
});
