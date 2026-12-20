// Run from the repository root with node scripts/capture-water.mjs DIR.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { isSoftwareAdapter } from "../src/quality.js";
import { measure } from "./look-metrics.mjs";

const out = process.argv[2];
if (process.argv.length !== 3 || !out) {
  console.error("usage: node scripts/capture-water.mjs DIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const width = 1920;
const height = 1080;
const studies = JSON.parse(readFileSync(new URL("../docs/look.json", import.meta.url), "utf8"));
// Water rectangles in screenshot pixels [left, top, right, bottom], excluding sky and dry foreground.
const studyViews = [
  ["golden-swell", "view=golden-swell&", 12, [0, 490, width, height]],
  ["open-sea-glitter", "view=open-sea-glitter&", 12, [0, 380, width, height]],
  ["windy-sea", "view=windy-sea&wind=24&", 1, [0, 180, width, height]],
  ["swash-foam", "study=swash-foam&clouds=overcast&", 1, [0, 0, 1180, 720]],
  ["caustics", "study=caustics&", 12.5, [0, 0, width, height]],
];
const views = [
  ...studyViews,
  ["shore", "", 12, [0, 470, width, 720]],
  ["shore-dusk", "sun=0&clouds=scattered&wind=24&", 12, [0, 470, width, 720]],
];

for (const [name] of studyViews) assert.ok(Object.hasOwn(studies, name), `missing study: ${name}`);

async function capture(name, query, time, tier) {
  const paths = [time, time + 1 / 30].map(t => `/index.html?${query}t=${t}&seed=1&tier=${tier}`);
  const result = execFileSync(
    process.execPath,
    [
      "scripts/gpu-capture.mjs",
      "--ready",
      `window.beachReady && !window.beachStats.software && window.beachStats.tier === '${tier}'`,
      ...paths.map(path => `${path}@${width}x${height}`),
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 300_000 },
  );
  const { adapter, shots } = JSON.parse(result);
  console.log("GPU", adapter);
  assert.ok(adapter && !isSoftwareAdapter(adapter), "expected a hardware GPU");
  assert.equal(shots.length, paths.length);
  const frames = [];
  for (const [i, shot] of shots.entries()) {
    const file = join(out, `${name}-${tier}${i ? "-next" : ""}.png`);
    console.log(shot.path, shot.ms, "ms", file);
    assert.equal(shot.path, paths[i]);
    assert.deepEqual(shot.console, []);
    copyFileSync(shot.file, file, constants.COPYFILE_EXCL);
    const image = sharp(file);
    const info = await image.metadata();
    assert.equal(info.format, "png");
    assert.equal(info.width, width);
    assert.equal(info.height, height);
    frames.push(await image.flatten({ background: "black" }).raw().toBuffer());
  }
  return frames;
}

function motion(a, b, [left, top, right, bottom]) {
  const pixels = (right - left) * (bottom - top);
  const drift = [0, 0, 0];
  let change = 0;
  let flashes = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) {
        const delta = b[i + c] - a[i + c];
        drift[c] += delta;
        change += Math.abs(delta);
      }
      // Moving edges usually change adjacent pixels together. Count isolated
      // green-channel jumps (strongest luma weight) with no such neighbour.
      const green = i + 1;
      const jump = b[green] - a[green];
      if (Math.abs(jump) < 48 || !x || !y || x === width - 1 || y === height - 1) continue;
      const follows = j => (b[j] - a[j]) * Math.sign(jump) >= 12;
      const neighbours = [green - 3, green + 3, green - width * 3, green + width * 3];
      if (!neighbours.some(follows)) flashes++;
    }
  }
  const meanChange = change / (3 * pixels);
  const maxDrift = Math.max(...drift.map(sum => Math.abs(sum) / pixels));
  const flashFraction = flashes / pixels;
  // Screen for frozen water, wholesale replacement, exposure steps and speckle.
  // Inspect the PNGs at 100% for local shimmer, seams, repeats and popping.
  const pass = meanChange >= 0.5 && meanChange <= 32 && maxDrift <= 10 && flashFraction <= 0.002;
  return { meanChange, maxDrift, flashFraction, pass };
}

// Across the windy-sea breaker foot, horizontal compression of the foam
// raises vertical contrast relative to horizontal contrast. Compare adjacent
// strips so gradual foreshortening doesn't register as a seam.
function breakerSeam(frame) {
  function contrast(top) {
    let vertical = 0;
    let horizontal = 0;
    for (let y = top; y < top + 10; y++) {
      for (let x = 340; x < 1340; x++) {
        const green = (y * width + x) * 3 + 1;
        vertical += Math.abs(frame[green + width * 3] - frame[green - width * 3]);
        horizontal += Math.abs(frame[green + 3] - frame[green - 3]);
      }
    }
    return horizontal && vertical ? vertical / horizontal : null;
  }

  let maxJump = 0;
  for (let y = 550; y <= 630; y++) {
    const above = contrast(y - 10);
    const below = contrast(y);
    if (above === null || below === null) return { missingContrast: y, pass: false };
    maxJump = Math.max(maxJump, below / above);
  }
  // The visible crease raised this ratio by 43–100% in the six study frames.
  return { maxJump, pass: maxJump <= 1.4 };
}

const failures = [];
for (const tier of ["high", "medium", "low"]) {
  for (const [name, query, time, water] of views) {
    const [a, b] = await capture(name, query, time, tier);
    if (tier === "high" && Object.hasOwn(studies, name)) {
      for (const row of measure(studies[name], { data: a, width, height })) {
        console.log(name, JSON.stringify(row));
        if (!row.pass) failures.push(`${name} ${row.name}`);
      }
    }
    if (name === "windy-sea") {
      for (const [i, frame] of [a, b].entries()) {
        const seam = breakerSeam(frame);
        console.log(name, tier, "breaker seam", i, JSON.stringify(seam));
        if (!seam.pass) failures.push(`${name} ${tier} breaker seam frame ${i}`);
      }
    }
    const pair = motion(a, b, water);
    console.log(name, tier, "motion", JSON.stringify(pair));
    if (!pair.pass) failures.push(`${name} ${tier} motion`);
  }
}
assert.deepEqual(failures, []);
