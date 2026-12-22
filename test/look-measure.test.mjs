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
