// Hardware-only. Keep the frames at native resolution and compare the
// untouched study with its photograph using the repository's own metrics.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { isSoftware } from "../src/quality.js";

const out = mkdtempSync(join(tmpdir(), "swash-"));
console.log(out);
const times = [-2, -1, 0, .75, 1.5, 2.5, 3.5, 4.5, 5.5];
const path = (study, time) => `/index.html?study=${study}&t=${time}&seed=1@1920x1080`;
const paths = [path("foam", .5), ...times.map(time => path("swash", time))];
const run = (...args) => execFileSync(process.execPath, args, { encoding: "utf8" });
const { adapter, shots } = JSON.parse(run("scripts/gpu-capture.mjs", "--out", out, "--ready",
  'window.beachReady || document.querySelector("p").textContent.includes("Unable")', ...paths));
console.log(adapter);
assert.ok(adapter && !isSoftware({ info: adapter }), "Hardware WebGPU required");
assert.equal(shots.length, paths.length);
for (const [i, shot] of shots.entries()) {
  assert.equal(shot.console?.length ?? 0, 0, JSON.stringify(shot.console));
  const { width, height } = await sharp(shot.file).metadata();
  assert.deepEqual([width, height], [1920, 1080]);
  const name = (i ? i - 1 : "foam") + ".png";
  console.log(name, shot.path);
  renameSync(shot.file, join(out, name));
}
const study = join(out, "foam.png");
run("scripts/look.mjs", "compare", "foam", study, join(out, "pair.png"));
const { results } = JSON.parse(run("scripts/look.mjs", "measure", "foam", study));
for (const { name, value, within } of results) console.log(name, value, within);
assert.ok(results.length && results.every(row => row.within), "Foam missed its targets");
