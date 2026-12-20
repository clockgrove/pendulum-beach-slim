// Run from the repository root on the GPU host with a fresh scratch directory.
// node scripts/capture-land.mjs DIR high
// node scripts/capture-land.mjs DIR medium
// node scripts/capture-land.mjs DIR low
// node scripts/capture-land.mjs DIR         # validate all tiers and publish
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";

const studies = [
  ["dry-sand-ripples", "study=dry-sand-ripples"],
  ["wet-rocks", "study=wet-rocks"],
  ["barnacles", "study=barnacles"],
  ["shore-detail", "study=shore-detail"],
  ["wet-sand-sheen", "study=wet-sand-sheen&clouds=scattered", 8.75],
  ["sky-golden-hour", "view=sky-golden-hour"],
  ["cloud-shadows", "view=cloud-shadows"],
  ["overcast", "view=overcast"],
];
const views = [
  ...studies,
  ["opening", "clouds=clear"],
  ["scattered", "clouds=scattered"],
  ["dusk", "sun=0"],
  ["storm", "clouds=overcast&wind=24"],
];

function pathsFor(tier, batch) {
  return batch.flatMap(([, query, time = 12]) =>
    [time, time + 1 / 30].map(
      (t) => `/index.html?${query}&t=${t}&seed=1&tier=${tier}`,
    ),
  );
}

function capture(tier, paths, out) {
  const result = execFileSync(
    process.execPath,
    [
      "scripts/gpu-capture.mjs",
      "--out",
      out,
      "--ready",
      `window.beachReady && !window.beachStats.software && window.beachStats.tier === '${tier}'`,
      ...paths.map((path) => `${path}@1920x1080`),
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 300_000 },
  );
  return JSON.parse(result);
}

function checkBatch({ adapter, shots }, paths, out, recording) {
  console.log("GPU", adapter, out);
  assert.ok(adapter.vendor || adapter.architecture || adapter.description);
  assert.equal(shots.length, paths.length);
  for (const [i, shot] of shots.entries()) {
    assert.equal(shot.path, paths[i]);
    assert.equal(shot.file, join(out, `0${i}-1920x1080.png`));
    assert.deepEqual(shot.console, [], shot.path);
    const digest = createHash("sha256").update(readFileSync(shot.file)).digest("hex");
    if (recording) shot.digest = digest;
    else assert.equal(shot.digest, digest, shot.file);
  }
}

async function pixels(file) {
  const image = sharp(file);
  const { format, width, height } = await image.metadata();
  assert.equal(format, "png");
  assert.equal(width, 1920);
  assert.equal(height, 1080);
  return image.removeAlpha().raw().toBuffer();
}

async function compare(name, first, next) {
  const a = await pixels(first);
  const b = await pixels(next);
  // Dry sand is still. On clear views the top quarter only contains
  // sky with slowly drifting cirrus. Elsewhere the wash and cloud shadows
  // can cross a pixel in one step, so report motion for visual review.
  const sky = ["sky-golden-hour", "wet-rocks", "opening", "dusk"].includes(name);
  const length = sky ? a.length / 4 : a.length;
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const delta = Math.abs(a[i] - b[i]);
    peak = Math.max(peak, delta);
    sum += delta;
  }
  console.log(name, sky ? "sky" : "frame", "peak", peak, "mean", sum / length);
  if (name === "dry-sand-ripples") assert.equal(peak, 0, name);
  if (sky) assert.ok(peak <= 2, `${name} sky changed by ${peak} levels`);
  if (name === "wet-sand-sheen") {
    // The draining film crosses the 1 mm contour in this foreground patch.
    let filmPeak = 0;
    for (let y = 978; y < 978 + 32; y++) {
      const start = (y * 1920 + 128) * 3;
      for (let i = start; i < start + 80 * 3; i++) {
        filmPeak = Math.max(filmPeak, Math.abs(a[i] - b[i]));
      }
    }
    console.log(name, "film peak", filmPeak);
    assert.ok(filmPeak <= 2, `${name} film changed by ${filmPeak} levels`);
  }
}

const [dir, requested] = process.argv.slice(2);
const tiers = ["high", "medium", "low"];
assert.ok(dir && process.argv.length <= 4, "expected DIR [high|medium|low]");
if (requested !== undefined) assert.ok(tiers.includes(requested));
const work = resolve(dir);
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const frames = new Map();
for (const tier of requested ? [requested] : tiers) {
  const root = join(work, tier);
  const manifest = join(root, "shots.json");
  let batches = [];
  if (requested) {
    mkdirSync(work, { recursive: true });
    mkdirSync(root); // Never reuse a partial capture or an old manifest.
  } else {
    const record = JSON.parse(readFileSync(manifest, "utf8"));
    assert.equal(record.revision, revision);
    batches = record.batches;
    assert.equal(batches.length, views.length / 4);
  }
  for (let start = 0; start < views.length; start += 4) {
    const batch = views.slice(start, start + 4);
    const paths = pathsFor(tier, batch);
    const out = join(root, String(start));
    if (requested) batches.push(capture(tier, paths, out));
    const result = batches[start / 4];
    checkBatch(result, paths, out, requested);
    for (const [i, [name]] of batch.entries()) {
      const first = result.shots[2 * i].file;
      const next = result.shots[2 * i + 1].file;
      await compare(name, first, next);
      frames.set(`${tier}/${name}.png`, first);
      frames.set(`${tier}/${name}-next.png`, next);
    }
  }
  if (requested) writeFileSync(manifest, JSON.stringify({ revision, batches }));
}

if (!requested) {
  const misses = [];
  for (const [name] of studies) {
    const result = spawnSync(
      process.execPath,
      ["scripts/look.mjs", "measure", name, frames.get(`high/${name}.png`)],
      { stdio: "inherit" },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) misses.push(name);
  }
  assert.deepEqual(misses, [], "photographic measurements failed");

  const out = "docs/frames/land";
  for (const tier of tiers) mkdirSync(join(out, tier), { recursive: true });
  for (const [path, file] of frames) copyFileSync(file, join(out, path));
}
