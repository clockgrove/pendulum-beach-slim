// Hardware study runner. Capture unmodified PNGs on the same adapter, then
// measure in the photographic coordinate system used by scripts/look.mjs.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { capture } from "./capture.mjs";

const views = {
  golden: "", twilight: "sun=0", scattered: "clouds=scattered", grey: "clouds=overcast",
  strong: "wind=18", dusk: "study=dusk", clouds: "study=clouds",
  overcast: "study=overcast", wind: "study=wind",
};
const out = ".gpu-capture/weather";
const run = (...args) => JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" }));
const studies = ["dusk", "clouds", "overcast", "wind"];
const days = ["golden", "twilight", "scattered", "grey", "strong"];
const times = [14, 18, 26];
const targets = process.argv.slice(2);
const all = !targets.length;
const controls = all || targets.includes("controls");
const shadows = all || targets.includes("shadows");
const names = new Set(all ? [...days, ...studies] : targets.filter(n => !["controls", "shadows"].includes(n)));
const path = (params, size = "1920x1080") => "/index.html?clean&" + params + "@" + size;
const requests = new Map();
const offshore = ["storm", "glitter"];
if (controls) {
  for (const view of offshore) {
    const query = "t=12&view=" + view;
    requests.set(view, path(query, "640x360"));
    requests.set(view + "-clear", path(query + "&clouds=clear", "640x360"));
    requests.set(view + "-input", path(query + "&set=clouds=clear", "640x360"));
    requests.set(view + "-seed", path(query + "&clouds=clear&seed=2", "640x360"));
  }
  for (const name of days) {
    names.add(name);
    if (name !== "golden") requests.set("input-" + name, path("t=12&set=" + views[name]));
  }
}
for (const name of names) {
  assert.ok(Object.hasOwn(views, name), "Unknown view " + name);
  requests.set(name, path("t=12&seed=1&" + views[name]));
}
if (shadows) {
  for (const t of [14, 26]) {
    requests.set("still" + t, path("t=" + t + "&clouds=scattered&wind=0", "640x360"));
  }
  for (const time of times) {
    for (const clouds of ["clear", "scattered"]) {
      requests.set(clouds + time, path("t=" + time + "&clouds=" + clouds, "640x360"));
    }
  }
}

// On the control run start at each view’s default, then change one native input
// while paused. Wait for the renderer and compositor to present the edit.
function ready() {
  if (!window.beachReady) return document.querySelector("p").textContent.includes("Unable");
  const set = new URLSearchParams(location.search).get("set");
  if (!set) return true;
  if (!window.edited) {
    const [key, value] = set.split("=");
    const input = document.getElementById(key);
    if (!input) {
      console.error("Missing weather control " + key);
      return true;
    }
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    window.edited = true;
    requestAnimationFrame(() => requestAnimationFrame(() => { window.presented = true; }));
  }
  return !!window.presented;
}
const { file, pixels } = await capture(out, requests, "(" + ready + ")()");
for (const name of names) {
  if (!studies.includes(name)) continue;
  const { results } = run("scripts/look.mjs", "measure", name, file(name));
  console.log(name, results.map(r => (r.within ? " " : " MISS ") + r.name + "=" +
    (Array.isArray(r.value) ? r.value : r.value?.toFixed(3))).join(""));
  if (results.some(r => !r.within)) process.exitCode = 1;
}

if (controls) {
  for (const view of offshore) {
    const clear = await pixels(view + "-clear");
    assert.ok(clear.equals(await pixels(view + "-input")), view + " Clear input differs from link");
    // The upper quarter is entirely sky. Changing the seed should no
    // longer move cloud detail through it once Clear is selected.
    const sky = rgb => rgb.subarray(0, 640 * 90 * 3);
    assert.ok(!sky(clear).equals(sky(await pixels(view))), view + " retained its preset sky");
    assert.ok(sky(clear).equals(sky(await pixels(view + "-seed"))), view + " still has clouds");
    console.log(view, "Clear removes preset clouds and matches link");
  }
  const original = await pixels("golden");
  for (const name of days.slice(1)) {
    const input = await pixels("input-" + name);
    assert.ok(input.equals(await pixels(name)), name + " input differs from paused link");
    assert.ok(!input.equals(original), name + " input had no effect");
    console.log(name, "input matches link");
  }
}

if (shadows) {
  // Matched clear frames subtract out wave, foam and spray motion. Follow
  // one shadow across the sea at left and the dry beach on the right.
  const samples = [];
  for (const t of times) {
    const clear = await pixels("clear" + t);
    const cloud = await pixels("scattered" + t);
    function attenuation(x, y, w, h) {
      let a = 0, b = 0;
      for (let j = y; j < y + h; j++) {
        for (let i = x; i < x + w; i++) {
          const k = 3 * (640 * j + i);
          a += clear[k] + clear[k + 1] + clear[k + 2];
          b += cloud[k] + cloud[k + 1] + cloud[k + 2];
        }
      }
      return 1 - b / a;
    }
    const sea = attenuation(5, 175, 98, 38);
    const sand = attenuation(550, 175, 85, 30);
    console.log(t, { sea, sand });
    samples.push({ sea, sand });
  }
  // The sky is above the hills here. With wind it should change, with
  // zero wind the same patch must remain still even as waves advance.
  async function skyDifference(first, last) {
    const a = await pixels(first);
    const b = await pixels(last);
    let change = 0;
    const length = 640 * 64 * 3;
    for (let i = 0; i < length; i++) change += Math.abs(a[i] - b[i]);
    return change / length;
  }
  assert.ok(await skyDifference("scattered14", "scattered26") > 3, "cloud motion");
  assert.equal(await skyDifference("still14", "still26"), 0, "motion without wind");
  const [arriving, across, gone] = samples;
  assert.ok(arriving.sea > arriving.sand + .05, "shadow reaches water first");
  assert.ok(across.sand > arriving.sand + .15, "shadow crosses sand");
  assert.ok(across.sea > gone.sea + .15 && across.sand > gone.sand + .15, "shadow clears both surfaces");
}
