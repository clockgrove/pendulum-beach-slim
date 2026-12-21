import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { measure, readImage, writePair } from "../scripts/look-metrics.mjs";

function stripes(levels, width) {
  const data = Buffer.from(levels.flatMap(level => [level, level, level]));
  return { width, height: levels.length / width, data };
}

test("colour means use sRGB bytes, light ratios average per-pixel linear luminance", () => {
  const data = Buffer.from([255, 0, 0, 0, 255, 0, 128, 128, 128, 0, 0, 0]);
  const study = {
    size: [4, 1],
    regions: {
      mix: { box: [0, 0, 2, 1], target: [127, 128, 1], tolerance: 0.5 },
      grey: { box: [2, 0, 1, 1], target: [128, 128, 128], tolerance: 0 },
      black: { box: [3, 0, 1, 1], target: [0, 0, 0], tolerance: 0 }
    },
    ratios: {
      contrast: { between: ["mix", "grey"], target: 2.1491, tolerance: 0.001 },
      undefined: { between: ["grey", "black"], target: 0, tolerance: 100 }
    },
    features: {}
  };
  const results = measure({ width: 4, height: 1, data }, study);
  assert.deepEqual(results.slice(0, 3).map(r => [r.value, r.pass]), [[127.5, true], [127.5, true], [0, false]]);
  assert.equal(results[9].pass, true);
  assert.equal(results[10].value, null);
  assert.equal(results[10].pass, false);
});

test("median bright widths and centre spacing exclude clipped and undersized runs", () => {
  const row = [0, 255, 0, 255, 255, 0, 255, 0, 255, 255, 255, 0, 255, 0];
  const common = { box: [1, 0, 12, 1], axis: "x", tone: "bright", threshold: 0.7, minWidth: 2, tolerance: 0 };
  const study = {
    size: [14, 1], regions: {}, ratios: {},
    features: {
      rim: { ...common, metric: "width", target: 2.5 },
      cells: { ...common, metric: "spacing", target: 5.5 }
    }
  };
  for (const image of [stripes(row, 14), stripes(row.flatMap(n => [n, n]), 28)]) {
    const results = measure(image, study);
    assert.deepEqual(results.map(r => [r.value, r.pass]), [[2.5, true], [5.5, true]]);
  }
});

test("vertical dark holes pool widths across columns without joining runs between columns", () => {
  const image = stripes([255, 255, 128, 255, 255, 128, 255, 128, 255, 255], 2);
  const hole = { box: [0, 0, 2, 5], axis: "y", tone: "dark", threshold: 0.25, metric: "width", target: 1.5, tolerance: 2 };
  const study = {
    size: [2, 5], regions: {}, ratios: {},
    features: { hole, spacing: { ...hole, metric: "spacing" } }
  };
  const [width, spacing] = measure(image, study);
  assert.equal(width.value, 1.5);
  assert.equal(spacing.value, null);
  assert.equal(spacing.pass, false);
  assert.equal(measure(stripes(Array(10).fill(0), 2), study)[0].pass, false);
});

test("PNG input and pair preserve native pixels with black below the shorter image", async t => {
  const dir = await mkdtemp(join(tmpdir(), "look-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const frame = join(dir, "frame.png"), pair = join(dir, "pair.png");
  const raw = { width: 1, height: 2, channels: 3 };
  const data = Buffer.from([10, 20, 30, 40, 50, 60]);
  await sharp(data, { raw }).png().toFile(frame);
  const right = await readImage(frame, "png");
  assert.deepEqual(right.data, data);
  await assert.rejects(readImage(frame, "jpeg"), /JPEG/);
  await writePair(stripes([10, 90], 2), right, pair);
  assert.deepEqual(await readImage(pair, "png"), {
    width: 3, height: 2,
    data: Buffer.from([10, 10, 10, 90, 90, 90, 10, 20, 30, 0, 0, 0, 0, 0, 0, 40, 50, 60])
  });
  await assert.rejects(writePair({ width: 8000, height: 6000 }, right, pair), /too large/);
});
