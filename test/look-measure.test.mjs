import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import studies from '../docs/studies.json' with { type: 'json' };

function frame(t) {
  const dir = mkdtempSync(join(tmpdir(), 'look-measure-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'frame.png');
}

function measure(name, path) {
  const output = execFileSync(process.execPath, ['scripts/look.mjs', 'measure', name, path]);
  const report = JSON.parse(output);
  assert.equal(report.study, name);
  return report.results;
}

test('every reference PNG matches its own measured targets', async t => {
  const path = frame(t);
  const photos = readdirSync('reference').filter(f => f.endsWith('.jpg'));
  assert.deepEqual(Object.values(studies).map(s => s.photo).sort(), photos.sort());
  for (const [name, study] of Object.entries(studies)) {
    const info = await sharp(join('reference', study.photo)).png().toFile(path);
    assert.equal(study.width, info.width);
    assert.equal(study.height, info.height);
    const results = measure(name, path);
    const regions = Object.entries(study.regions);
    assert.ok(study.owner && regions.length >= 2 && study.features.length);
    assert.equal(results.length, regions.length + 1 + study.features.length);
    const { numerator, denominator } = study.ratio;
    for (const [label, spec] of [
      ...regions, [numerator + ' / ' + denominator, study.ratio],
      ...study.features.map(f => [f.name, f])
    ]) {
      const row = results.find(r => r.name === label);
      assert.ok(row?.within, name + ' ' + label);
      assert.equal(row.tolerance, spec.tolerance);
      assert.deepEqual(row.target, spec.rgb ?? spec.target);
      if (spec === study.ratio) {
        assert.equal(Number(row.value.toFixed(3)), spec.target);
      } else {
        assert.deepEqual(row.value, row.target);
      }
    }
  }
});

test('dark frame misses colours, undefined light ratio and absent foam', async t => {
  const path = frame(t);
  await sharp({ create: { width: 640, height: 427, channels: 3, background: 'black' } })
    .png().toFile(path);
  const results = measure('foam', path);
  assert.deepEqual(results.map(r => r.value), [[0, 0, 0], [0, 0, 0], [0, 0, 0], null, 0, 0]);
  assert.ok(results.every(r => r.within === false));
});

test('foam holes pass at the length limit and miss one pixel beyond it', async t => {
  const path = frame(t);
  const width = 1280;
  const height = 853;
  for (const length of [15, 16]) {
    // Each scan crosses one complete grey opening between two lighter banks.
    const data = Buffer.alloc(width * height * 3, 180);
    for (let y = 0; y < height; y++) {
      const start = (y * width + 200) * 3;
      data.fill(160, start, start + length * 3);
    }
    await sharp(data, { raw: { width, height, channels: 3 } }).png().toFile(path);
    const result = measure('foam', path).find(row => row.name === 'foam holes');
    assert.deepEqual(result, {
      name: 'foam holes', unit: 'ref px', target: 12, tolerance: 3,
      value: length, within: length === 15
    });
  }
});
