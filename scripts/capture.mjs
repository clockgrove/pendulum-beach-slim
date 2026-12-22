// Named hardware frames for the study runners. Validate the PNG itself
// before handing its path or RGB samples to a measurement.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { isSoftware } from "../src/quality.js";

const beachReady = "window.beachReady || document.querySelector('p')?.textContent.includes('Unable')";

export async function capture(out, requests, ready = beachReady) {
  const args = ["scripts/gpu-capture.mjs", "--out", out, "--ready", ready, ...requests.values()];
  const { adapter, shots } = JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" }));
  console.log(adapter);
  assert.ok(adapter && !isSoftware({ info: adapter }), "Hardware WebGPU required");
  assert.equal(shots.length, requests.size);
  const file = name => join(out, name + ".png");
  let index = 0;
  for (const [name, url] of requests) {
    const shot = shots[index++];
    assert.deepEqual(shot.console, [], name + " browser diagnostics: " + shot.console);
    const { format, width, height } = await sharp(shot.file).metadata();
    assert.equal(format, "png", name + " capture format");
    assert.ok(url.endsWith("@" + width + "x" + height), name + " capture size");
    await rename(shot.file, file(name));
  }
  const pixels = name => sharp(file(name)).removeAlpha().raw().toBuffer();
  return { file, pixels };
}
