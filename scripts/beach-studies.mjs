// Run at the repository root. Keep raw, full-size hardware captures for review.
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { views } from "../src/views.js";

const names = process.argv.length > 2 ? process.argv.slice(2) : ["default", ...Object.keys(views)];
const paths = names.map(name => {
  if (name !== "default" && !Object.hasOwn(views, name)) throw new Error("Unknown study " + name);
  const query = name === "default" ? "clean" : "study=" + name;
  return "/index.html?t=12&seed=1&" + query + "@1920x1080";
});
const out = ".gpu-capture/beach";
const run = (...args) => JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" }));
const { adapter, shots } = run("scripts/gpu-capture.mjs", "--out", out, "--ready",
  'window.beachReady || document.querySelector("p").textContent.includes("Unable")', ...paths);
console.log(adapter);
if (shots.length !== names.length) throw new Error("Incomplete capture");
for (const [i, shot] of shots.entries()) {
  const name = names[i];
  if (shot.console?.length || shot.width !== 1920 || shot.height !== 1080) {
    console.error(shot);
    process.exitCode = 1;
    continue;
  }
  const file = out + "/" + name + ".png";
  copyFileSync(shot.file, file);
  if (name === "default" || name === "inland") continue;
  const { results } = run("scripts/look.mjs", "measure", name, file);
  console.log(name, results.map(r => (r.within ? " " : " MISS ") + r.name + "=" +
    (Array.isArray(r.value) ? r.value : r.value?.toFixed(3))).join(""));
  if (results.some(r => !r.within)) process.exitCode = 1;
}
