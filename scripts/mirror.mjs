// Hardware study. Keep the camera, seed and sample boxes fixed across the retreat.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { isSoftware } from "../src/quality.js";

const out = mkdtempSync(join(tmpdir(), "mirror-"));
console.log(out);
const frames = [["retreat", 13], ["fresh", 15], ["draining", 17.25], ["dry", 20]];
const paths = frames.map(([, t]) => `/index.html?study=mirror&t=${t}&seed=1@1920x1080`);
const run = (...args) => execFileSync(process.execPath, args, { encoding: "utf8" });
const { adapter, shots } = JSON.parse(run("scripts/gpu-capture.mjs", "--out", out, "--ready",
  'window.beachReady || document.querySelector("p").textContent.includes("Unable")', ...paths));
console.log(adapter);
assert.ok(adapter && !isSoftware({ info: adapter }), "Hardware WebGPU required");
assert.equal(shots.length, paths.length);

const cloud = {};
for (const [i, shot] of shots.entries()) {
  const [name, time] = frames[i];
  assert.equal(shot.path, paths[i].split("@")[0]);
  assert.equal(shot.console.length, 0, JSON.stringify(shot.console));
  const { width, height } = await sharp(shot.file).metadata();
  assert.deepEqual([width, height], [1920, 1080]);
  const file = join(out, name + ".png");
  renameSync(shot.file, file);
  const { results } = JSON.parse(run("scripts/look.mjs", "measure", "mirror", file));
  cloud[name] = results.find(row => row.name === "cloud reflection").value;
  console.log(name, time, cloud[name]);
  if (name === "fresh") {
    run("scripts/look.mjs", "compare", "mirror", file, join(out, "pair.png"));
    for (const row of results) console.log(row.name, row.value, row.within);
    assert.ok(results.every(row => row.within), "Mirror missed its targets");
  }
}

// After the bright cloud disappears the same damp grains lighten as they dry.
for (let c = 0; c < 3; c++) {
  assert.ok(cloud.fresh[c] > cloud.dry[c] && cloud.dry[c] > cloud.draining[c],
    "Expected reflected cloud, dark damp grains, then lighter dry sand");
}
