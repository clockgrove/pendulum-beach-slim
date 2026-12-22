// Hardware evidence. The five shore views and offshore gale are untouched
// renders. Only the extra control frame omits the airborne crest draw.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { capture } from "./capture.mjs";

const out = await mkdtemp(join(tmpdir(), "foam-"));
console.log(out);
const path = query => "/index.html?clean&seed=1&" + query + "@1920x1080";
const group = process.argv[2];
assert.ok(!group || ["studies", "crouch", "spray"].includes(group));
const requests = new Map();
if (!group || group === "studies") {
  requests.set("foam", path("study=foam&t=.5"));
  requests.set("wind", path("study=wind&t=12"));
}
if (!group || group === "crouch") {
  requests.set("fresh", path("study=breaker&t=3.6"));
  requests.set("lace", path("study=lace&t=1.5"));
  requests.set("strand", path("study=lace&t=4.5"));
}
if (!group || group === "spray") {
  requests.set("spray", path("view=sea&direction=42&wind=19&t=1"));
  requests.set("control", path("view=sea&direction=42&wind=6&t=1&control"));
}

// Change the native wind slider on the paused control and let the solver
// replay. Leave waves, whitecaps, clouds and any rock spray in the image.
function ready() {
  if (!window.beachReady) return document.querySelector("p").textContent.includes("Unable");
  if (!new URLSearchParams(location.search).has("control")) return true;
  if (!window.changed) {
    window.changed = true;
    const pass = GPURenderPassEncoder.prototype;
    const draw = pass.draw;
    pass.draw = function (vertices, instances, ...args) {
      if (vertices === 4 && instances === 64 * 64) return;
      return draw.call(this, vertices, instances, ...args);
    };
    const wind = document.querySelector("#wind");
    wind.value = 19;
    wind.dispatchEvent(new Event("input", { bubbles: true }));
    window.beachReady = false;
    return false;
  }
  return true;
}

const { file, pixels } = await capture(out, requests, "(" + ready + ")()");
for (const name of ["foam", "wind"]) {
  if (!requests.has(name)) continue;
  const run = (...args) => execFileSync(process.execPath, ["scripts/look.mjs", ...args]);
  run("compare", name, file(name), file(name + "-pair"));
  const { results } = JSON.parse(run("measure", name, file(name)));
  for (const { name, value, within } of results) console.log(name, value, within);
  if (!results.length || results.some(row => !row.within)) process.exitCode = 1;
}

if (requests.has("spray")) {
  const wind = await pixels("spray"), control = await pixels("control");
  let brighter = 0;
  for (let i = 0; i < wind.length; i += 3) {
    if (wind[i] > control[i] + 24 && wind[i + 1] > control[i + 1] + 20) brighter++;
  }
  console.log("Pixels lit by offshore crest spray", brighter);
  assert.ok(brighter > 1500, "Expected visible spray away from rocks");
}
