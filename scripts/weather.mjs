// Hardware study runner. Capture unmodified PNGs on the same adapter, then
// measure in the photographic coordinate system used by scripts/look.mjs.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import sharp from "sharp";
import { isSoftware } from "../src/quality.js";

const views = {
  golden: "", twilight: "sun=0", scattered: "clouds=scattered", grey: "clouds=overcast",
  strong: "wind=18", dusk: "study=dusk", clouds: "study=clouds",
  overcast: "study=overcast", wind: "study=wind",
};
const out = ".gpu-capture/weather";
const file = name => out + "/" + name + ".png";
const run = (...args) => JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" }));
const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(views);
const paths = names.map(name => {
  assert.ok(Object.hasOwn(views, name), "Unknown view " + name);
  return "/index.html?clean&t=12&seed=1&" + views[name] + "@1920x1080";
});
const { adapter, shots } = run("scripts/gpu-capture.mjs", "--out", out, "--ready",
  'window.beachReady || document.querySelector("p").textContent.includes("Unable")', ...paths);
console.log(adapter);
assert.ok(adapter && !isSoftware({ info: adapter }), "Hardware WebGPU required");
assert.equal(shots.length, names.length);
for (const [i, shot] of shots.entries()) {
  const name = names[i];
  assert.deepEqual(shot.console, [], name + " browser diagnostics: " + shot.console);
  const { width, height } = await sharp(shot.file).metadata();
  assert.deepEqual([width, height], [1920, 1080]);
  await rename(shot.file, file(name));
  if (!views[name].includes("study=")) continue;
  const { results } = run("scripts/look.mjs", "measure", name, file(name));
  console.log(name, results.map(r => (r.within ? " " : " MISS ") + r.name + "=" +
    (Array.isArray(r.value) ? r.value : r.value?.toFixed(3))).join(""));
  if (results.some(r => !r.within)) process.exitCode = 1;
}
