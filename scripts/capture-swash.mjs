// Run from the repository root on the GPU capture host.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import sharp from "sharp";

// The 5 mm contour near z = -1 m reaches its maximum at 4 s and
// retreats until the next swell arrives around 9 s.
const times = [0, 1, 2, 3, 4, 5, 6, 7.5, 9];
const paths = times.map(
  (t) => `/index.html?study=swash-cycle&t=${t}&seed=1&tier=high`,
);
paths.push("/index.html?study=swash-foam&t=1&seed=1&tier=high&clouds=overcast");

const work = mkdtempSync(join(tmpdir(), "swash-"));
try {
  const result = execFileSync(
    process.execPath,
    [
      "scripts/gpu-capture.mjs",
      "--out",
      work,
      "--ready",
      "window.beachReady && !window.beachStats.software && window.beachStats.tier === 'high'",
      ...paths.map((path) => `${path}@1920x1080`),
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 300_000 },
  );
  const { adapter, shots } = JSON.parse(result);
  console.log("GPU", adapter);
  assert.equal(shots.length, paths.length);
  for (const [i, shot] of shots.entries()) {
    console.log(shot.path, shot.ms, "ms", shot.console);
    assert.equal(shot.path, paths[i]);
    const frame = await sharp(shot.file).metadata();
    assert.equal(frame.format, "png");
    assert.equal(frame.width, 1920);
    assert.equal(frame.height, 1080);
  }

  const study = shots.at(-1);
  execFileSync(process.execPath, ["scripts/look.mjs", "measure", "swash-foam", study.file], {
    stdio: "inherit",
  });

  const out = "docs/frames/swash";
  mkdirSync(out, { recursive: true });
  for (const shot of shots) {
    const name = shot === study ? "study.png" : basename(shot.file);
    copyFileSync(shot.file, join(out, name));
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
