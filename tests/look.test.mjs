import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { link, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import studies from "../docs/look.json" with { type: "json" };

const script = fileURLToPath(new URL("../scripts/look.mjs", import.meta.url));
const photos = fileURLToPath(new URL("../reference/", import.meta.url));

function run(...args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), "look-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("measure reports every stored target and the corresponding reference PNG reading", async t => {
  const frame = join(await workspace(t), "frame.png");
  const files = (await readdir(photos)).filter(file => file.endsWith(".jpg"));
  assert.deepEqual(files.sort(), Object.keys(studies).map(name => `${name}.jpg`).sort());
  for (const [name, study] of Object.entries(studies)) {
    const photo = sharp(join(photos, `${name}.jpg`));
    const { width, height } = await photo.png().toFile(frame);
    assert.deepEqual([width, height], study.size, name);
    const { status, stdout, stderr } = run("measure", name, frame);
    assert.equal(status, 0, stderr);
    const [heading, ...lines] = stdout.trim().split("\n");
    assert.equal(heading, `${name} · ${study.owner}`);

    function check(label, unit, target, tolerance, precision) {
      const line = lines.shift()?.replace(/ +/g, " ");
      const prefix = `PASS ${label} ${unit} target ${target} ± ${tolerance} frame `;
      assert.ok(line?.startsWith(prefix), `${name}: expected ${prefix}, got ${line}`);
      const value = Number(line.slice(prefix.length));
      assert.ok(Math.abs(value - target) <= precision + 1e-9, `${name}: ${line}`);
    }
    for (const [label, region] of Object.entries(study.regions)) {
      for (const [i, channel] of ["R", "G", "B"].entries()) {
        check(`${label} ${channel}`, "sRGB", region.target[i], region.tolerance, 0.5);
      }
    }
    for (const [label, ratio] of Object.entries(study.ratios)) {
      check(label, "ratio", ratio.target, ratio.tolerance, 0.005);
    }
    for (const [label, feature] of Object.entries(study.features)) {
      check(label, "px", feature.target, feature.tolerance, 0);
    }
    assert.deepEqual(lines, []);
  }
});

test("measure distinguishes out-of-tolerance readings and missing signals from input errors", async t => {
  const frame = join(await workspace(t), "black.png");
  await sharp({ create: { width: 128, height: 85, channels: 3, background: "black" } }).png().toFile(frame);
  const { status, stdout, stderr } = run("measure", "swash-foam", frame);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^MISS +foam R +sRGB +target 214 ± 15 +frame 0$/m);
  assert.match(stdout, /^MISS +foam \/ sand +ratio +target 2\.91 ± 0\.58 +frame missing$/m);
  assert.match(stdout, /^MISS +swash rim +px +target 17 ± 4\.5 +frame missing$/m);
});

test("pair places both images at native size and pads below the frame with black", async t => {
  const dir = await workspace(t);
  const frame = join(dir, "frame.png"), output = join(dir, "comparison.png");
  const photo = sharp(join(photos, "swash-foam.jpg"));
  const { width, height } = await photo.metadata();
  const pixels = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  await sharp(pixels, { raw: { width: 2, height: 2, channels: 3 } }).png().toFile(frame);
  const { status, stderr } = run("pair", "swash-foam", frame, output);
  assert.equal(status, 0, stderr);
  const pair = sharp(output);
  const meta = await pair.metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["png", width + 2, height]);
  const left = await pair.clone().extract({ left: 0, top: 0, width, height }).raw().toBuffer();
  const right = await pair.extract({ left: width, top: 0, width: 2, height }).raw().toBuffer();
  assert.ok(left.equals(await photo.raw().toBuffer()));
  assert.deepEqual(right, Buffer.concat([pixels, Buffer.alloc((height - 2) * 6)]));
});

test("pair preserves native size beyond 40 million output pixels", async t => {
  const dir = await workspace(t);
  const frame = join(dir, "frame.png"), output = join(dir, "comparison.png");
  const create = { width: 6912, height: 5184, channels: 3, background: "white" };
  await sharp({ create }).png().toFile(frame);
  const { status, stderr } = run("pair", "swash-eye", frame, output);
  assert.equal(status, 0, stderr);
  const pair = sharp(output);
  const { format, width, height } = await pair.metadata();
  assert.deepEqual([format, width, height], ["png", 8192, 5184]);
  const bottom = await pair.extract({ left: 0, top: height - 1, width, height: 1 }).raw().toBuffer();
  assert.deepEqual(bottom, Buffer.concat([Buffer.alloc(1280 * 3), Buffer.alloc(6912 * 3, 255)]));
});

test("invalid calls fail with exit 2 and pairing cannot overwrite the input through a link", async t => {
  const dir = await workspace(t);
  const frame = join(dir, "frame.png"), alias = join(dir, "alias.png");
  await sharp(join(photos, "swash-foam.jpg")).resize(32).png().toFile(frame);
  await link(frame, alias);
  const original = await readFile(frame);
  for (const [args, message] of [
    [["pair", "swash-foam", frame], /usage/],
    [["measure", "constructor", frame], /Unknown study/],
    [["measure", "swash-foam", join(photos, "swash-foam.jpg")], /PNG/],
    [["pair", "swash-foam", frame, alias], /overwrite input/]
  ]) {
    const { status, stderr } = run(...args);
    assert.equal(status, 2, stderr);
    assert.match(stderr, message);
  }
  assert.deepEqual(await readFile(frame), original);
});
