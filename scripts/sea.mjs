// Hardware-only acceptance run. CI's browser uses a software adapter.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { capture } from "./capture.mjs";

const out = process.argv[2];
if (!out) throw new Error("Usage: node scripts/sea.mjs NEW_DIRECTORY");
await mkdir(out);
const views = {
  calm: "view=sea&wind=1",
  moderate: "view=sea&wind=6",
  rough: "view=sea&wind=15",
  next: "view=sea&wind=6&t=" + (12 + 1/30),
  across: "view=sea&wind=6&direction=75",
  beach: "view=beach",
  glitter: "view=glitter",
  swell: "view=swell",
  storm: "view=storm",
  cost: "view=sea&seaCost",
};

const requests = new Map();
for (const [name, query] of Object.entries(views)) {
  const params = new URLSearchParams(query);
  if (!params.has("t")) params.set("t", 12);
  const size = name === "cost" ? "900x420" : "1920x1080";
  requests.set(name, "/index.html?clean&" + params + "@" + size);
}

function run(...args) {
  return execFileSync(process.execPath, args, { encoding: "utf8" });
}

const { file, pixels } = await capture(out, requests);
const mid = await pixels("moderate");
const next = await pixels("next");
function difference(other, first, rows) {
  let sum = 0, peak = 0;
  const stride = 1920 * 3;
  for (let i = first * stride; i < (first + rows) * stride; i++) {
    const delta = Math.abs(other[i] - mid[i]);
    sum += delta;
    peak = Math.max(peak, delta);
  }
  return { mean: sum / (rows * stride), peak };
}

// Start at the first complete row below the sea camera's horizon.
const horizon = Math.ceil(1080 * (.5 + 1.15 * Math.tan(-.145)));
const edge = difference(next, horizon, 12);
console.log("Horizon", horizon, edge);
assert.ok(edge.peak <= 1, "horizon changed by more than one code level");
for (const name of ["next", "calm", "rough", "across"]) {
  const water = difference(name === "next" ? next : await pixels(name), 540, 540);
  console.log("Lower half vs moderate", name, water);
  assert.ok(water.mean > 1, name + " did not change the water");
}

for (const study of ["glitter", "swell", "storm"]) {
  const { results } = JSON.parse(run("scripts/look.mjs", "measure", study, file(study)));
  run("scripts/look.mjs", "compare", study, file(study), file(study + "-pair"));
  for (const { name, value, within } of results) {
    console.log(study, name, value, within);
    assert.ok(within, study + " missed " + name);
  }
}
console.log("Read tier timings in", file("cost"));
