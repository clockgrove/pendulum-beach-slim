import assert from "node:assert/strict";
import test from "node:test";
import { measure } from "../scripts/look-metrics.mjs";

const scan = {
  name: "crests", region: "band", axis: "x", tone: "light", threshold: 0.5,
  metric: "width", target: 2, tolerance: 0
};

function study(width, height, scales = [scan]) {
  return {
    width, height,
    regions: { band: [0, 0, width, height], first: [0, 0, 1, 1] },
    colours: [{ region: "band", target: [128, 128, 128], tolerance: 1 }],
    ratios: [{ numerator: "band", denominator: "first", target: 0.5, tolerance: 0 }],
    scales
  };
}

function frame(...lines) {
  const data = Buffer.from([...lines.join("")].flatMap(c => Array(3).fill(c === "#" ? 255 : 0)));
  return { data, width: lines[0].length, height: lines.length };
}

test("channel means and linear-light ratios use the mapped regions", () => {
  const spec = study(2, 1);
  const [colour, ratio] = measure(spec, frame("##..", "##.."));
  assert.deepEqual(colour.value, [127.5, 127.5, 127.5]);
  assert.equal(colour.pass, true);
  assert.equal(ratio.value, 0.5);
  assert.equal(ratio.pass, true);

  const rgb = { width: 2, height: 1, data: Buffer.from([255, 0, 0, 0, 128, 0]) };
  spec.colours[0] = { region: "band", target: [128, 64, 1], tolerance: 1 };
  const [mixed, light] = measure(spec, rgb);
  assert.deepEqual(mixed.value, [127.5, 64, 0]);
  assert.equal(mixed.pass, true);
  const expected = (0.2126 + 0.7152 * 0.21586050011389926) / 2 / 0.2126;
  assert.ok(Math.abs(light.value - expected) < 1e-12);
  assert.equal(light.pass, false);
  spec.colours[0].target[2] = 2;
  assert.equal(measure(spec, rgb)[0].pass, false);
});

test("width pools complete runs inside the band and averages the two middle ranks", () => {
  const spec = study(12, 2);
  spec.regions.strip = [1, 0, 10, 2];
  spec.scales = [{ ...scan, region: "strip" }];
  const [, , width] = measure(spec, frame(".##.#.##.##.", "..###.####.."));
  assert.equal(width.value, 2.5);
  assert.equal(width.pass, false);
});

test("spacing ignores grain before pairing centres and never pairs across rows", () => {
  const spec = study(12, 2, [
    { ...scan, metric: "spacing", minWidth: 2, target: 6.5 },
    { ...scan, metric: "spacing", target: 6.5 },
    { ...scan, minWidth: 2, target: 3 }
  ]);
  const [, , spacing, noisy, width] = measure(spec, frame(".##..#.###..", "..####......"));
  assert.equal(spacing.value, 6.5);
  assert.equal(spacing.pass, true);
  assert.equal(noisy.value, 3.25);
  assert.equal(noisy.pass, false);
  assert.equal(width.value, 3);
});

test("vertical dark runs and the minimum width use reference pixels", () => {
  const spec = study(1, 4, [{ ...scan, axis: "y", tone: "dark", minWidth: 2 }]);
  const [, , width] = measure(spec, frame("#", "#", ".", ".", ".", ".", "#", "#"));
  assert.equal(width.value, 2);
  assert.equal(width.pass, true);
});

test("the scaled solar disc passes at the upper limit and fails one frame pixel beyond it", () => {
  const spec = study(1280, 1, [{ ...scan, name: "solar disc", target: 24, tolerance: 6 }]);
  const disc = pixels => frame(("." + "#".repeat(pixels)).padEnd(3712, "."));
  const [, , limit] = measure(spec, disc(87));
  assert.equal(limit.value, 30);
  assert.equal(limit.pass, true);
  const [, , beyond] = measure(spec, disc(88));
  assert.equal(beyond.value, 88 * 1280 / 3712);
  assert.equal(beyond.pass, false);
});

test("a run exactly at the scaled minimum width survives filtering", () => {
  const spec = study(3, 1, [{ ...scan, minWidth: 1, target: 1 }]);
  const [, , width] = measure(spec, frame(".".repeat(49) + "#".repeat(49) + ".".repeat(49)));
  assert.equal(width.value, 1);
  assert.equal(width.pass, true);
});

test("missing features, zero denominators and collapsed regions fail", () => {
  const spec = study(8, 1);
  const [, ratio, width] = measure(spec, frame("........"));
  for (const row of [ratio, width]) {
    assert.equal(row.value, null);
    assert.equal(row.pass, false);
  }
  spec.colours[0].region = "first";
  const [colour] = measure(spec, frame("##"));
  assert.equal(colour.value, null);
  assert.equal(colour.pass, false);
});

test("rejects out-of-bounds regions and invalid scans", () => {
  const spec = study(4, 1);
  spec.regions.first = [3, 0, 2, 1];
  assert.throws(() => measure(spec, frame(".##.")), /outside reference/);
  const invalid = study(4, 1, [{ ...scan, threshold: NaN }]);
  assert.throws(() => measure(invalid, frame(".##.")), /invalid scan/);
});
