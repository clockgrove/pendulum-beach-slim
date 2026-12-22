import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';

test('compare preserves both native pixel grids and pads below the shorter image', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'look-compare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const photo = 'reference/swash-foam.jpg';
  const frame = join(dir, 'frame.png');
  const output = join(dir, 'pair.png');
  await sharp('reference/sky-golden-hour.jpg').extract({ left: 10, top: 0, width: 601, height: 960 })
    .png().toFile(frame);
  execFileSync(process.execPath, ['scripts/look.mjs', 'compare', 'foam', frame, output]);
  const { width, height, format } = await sharp(output).metadata();
  assert.deepEqual([width, height, format], [1881, 960, 'png']);
  for (const [input, left] of [[photo, 0], [frame, 1280]]) {
    const { width, height } = await sharp(input).metadata();
    const pixels = await sharp(input).ensureAlpha().raw().toBuffer();
    const actual = await sharp(output).extract({ left, top: 0, width, height }).raw().toBuffer();
    assert.ok(actual.equals(pixels), input);
  }
  const padding = await sharp(output).extract({ left: 0, top: 853, width: 1280, height: 107 })
    .raw().toBuffer();
  assert.ok(padding.every(byte => byte === 0));
});
