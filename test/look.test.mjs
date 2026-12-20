import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";

const studies = JSON.parse(await readFile("docs/look.json", "utf8"));

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), "look-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function run(status, ...args) {
  const result = spawnSync(process.execPath, ["scripts/look.mjs", ...args], { encoding: "utf8" });
  assert.equal(result.status, status, result.stderr || result.stdout);
  return result;
}

test("every photograph has a study named after the file", async () => {
  const photos = (await readdir("reference")).filter(name => /\.jpe?g$/i.test(name));
  assert.deepEqual(Object.values(studies).map(s => s.reference).sort(), photos.sort());
  for (const [name, study] of Object.entries(studies)) {
    assert.equal(study.reference, name + ".jpg");
    assert.ok(study.owner.trim());
  }
});

for (const [name, study] of Object.entries(studies)) {
  test(`measure reproduces the stored calibration for ${name}`, async t => {
    const frame = join(await workspace(t), "photo.png");
    const { width, height } = await sharp("reference/" + study.reference).png().toFile(frame);
    assert.deepEqual([width, height], [study.width, study.height]);
    const { stdout } = run(0, "measure", name, frame);
    const [header, ...lines] = stdout.trim().split("\n");
    assert.equal(header, `${name} (${study.owner})`);
    const expected = [
      ...study.colours.map(c => [`colour ${c.region}`, c]),
      ...study.ratios.map(r => [`luminance ${r.numerator}/${r.denominator}`, r]),
      ...study.scales.map(s => [`${s.name} ${s.metric} (px)`, s])
    ];
    assert.equal(lines.length, expected.length);
    for (const [i, [label, spec]] of expected.entries()) {
      const { target, tolerance } = spec;
      const [report, value] = lines[i].split("  frame ");
      assert.equal(report, `PASS  ${label}  target ${JSON.stringify(target)}  tolerance ${tolerance}`);
      const actual = JSON.parse(value);
      if (spec.axis) {
        assert.equal(actual, target, label);
      } else if (spec.numerator) {
        assert.equal(Number(actual.toFixed(2)), target, label);
      } else {
        assert.deepEqual(actual.map(Math.round), target, label);
      }
    }
  });
}

test("a fully transparent frame fails on colour, undefined ratios and absent features", async t => {
  const frame = join(await workspace(t), "blank.png");
  const { width, height } = studies["swash-foam"];
  await sharp({ create: { width, height, channels: 4, background: "#ffffff00" } }).png().toFile(frame);
  const { stdout } = run(1, "measure", "swash-foam", frame);
  assert.match(stdout, /^FAIL  colour foam .* frame \[0,0,0\]$/m);
  assert.match(stdout, /^FAIL  luminance foam\/water .* frame missing$/m);
  assert.match(stdout, /^FAIL  foam opening width .* frame missing$/m);
  assert.match(stdout, /^FAIL  swash rim width .* frame missing$/m);
});

test("invalid input is distinct from a failed target", () => {
  const jpeg = "reference/swash-foam.jpg";
  assert.match(run(2, "measure", "unknown", jpeg).stderr, /unknown study/);
  assert.match(run(2, "measure", "swash-foam", jpeg).stderr, /expected png/);
  assert.match(run(2, "compare", "swash-foam", jpeg).stderr, /usage/);
});

test("compare preserves native RGBA pixels on both sides and pads only below", async t => {
  const dir = await workspace(t);
  const photo = await sharp("reference/swash-foam.jpg").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const height of [7, photo.info.height + 5]) {
    const frame = join(dir, `frame-${height}.png`);
    const output = join(dir, `pair-${height}.png`);
    const raw = { width: 17, height, channels: 4 };
    const pixels = Buffer.alloc(raw.width * height * 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 37 + 1) % 256;
    await sharp(pixels, { raw }).png().toFile(frame);
    run(0, "compare", "swash-foam", frame, output);
    run(2, "compare", "swash-foam", frame, frame);
    assert.ok((await sharp(frame).raw().toBuffer()).equals(pixels));

    const pair = sharp(output);
    const { width: w, height: h, channels } = await pair.metadata();
    assert.equal(w, photo.info.width + raw.width);
    assert.equal(h, Math.max(height, photo.info.height));
    assert.equal(channels, 4);
    for (const [left, { width, height }, data] of [[0, photo.info, photo.data], [photo.info.width, raw, pixels]]) {
      const side = await pair.clone().extract({ left, top: 0, width, height: h }).raw().toBuffer();
      assert.ok(side.subarray(0, data.length).equals(data));
      assert.ok(side.subarray(data.length).equals(Buffer.alloc(width * (h - height) * 4)));
    }
  }
});
