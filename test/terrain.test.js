import test from "node:test";
import assert from "node:assert/strict";
import { bedHeight, rocksNear } from "../src/terrain.js";

test("water can sample offshore depth, the sloping wash and wind relief", () => {
  assert.equal(bedHeight(0, 0), 0);
  for (let z = -10; z < 10; z++) {
    assert.ok(bedHeight(-2, z) < 0 && bedHeight(2, z) > 0);
    assert.ok(bedHeight(6, z) > .29);
  }
  const profile = Array.from({length: 100}, (_, i) => bedHeight(5 + i / 100, 0));
  const crests = profile.filter((h, i) => h > profile[i-1] && h > profile[i+1]);
  assert.ok(crests.length >= 4);
});

test("water obstacles keep their footprints and elevations as the camera walks", () => {
  const here = rocksNear(0);
  const first = here[0];
  assert.deepEqual([first.x, first.z, first.rx, first.rz, first.height], [-.96, 6.6, .91, .82, .85]);
  assert.ok(here.some(r => r.base < 0 && r.top > 0));
  assert.ok(here.some(r => r.base > 0));
  for (const z of [-812, 0, 828]) {
    const rocks = rocksNear(z);
    assert.ok(rocks.length > 0 && rocks.length <= 80);
    for (const r of rocks) {
      assert.equal(r.base, bedHeight(r.x, r.z));
      assert.equal(r.top, r.base + r.height);
      assert.ok(r.rx > 0 && r.rz > 0 && r.height > 0);
    }
    const overlap = list => list.filter(r => Math.abs(r.z - z) < 20);
    assert.deepEqual(overlap(rocks), overlap(rocksNear(z + 10)));
  }
});

test("short wash rocks leave ten centimetres for growth and dry stone after erosion", () => {
  const wash = rocksNear(0).filter(r => r.base < 0);
  assert.ok(wash.some(r => Math.abs(r.x + 2.546) < .001 && Math.abs(r.z + 4.142) < .001));
  for (const rock of wash) {
    // At 78% of the height the central axis is still inside even the deepest cut.
    assert.ok(rock.base + .78 * rock.height >= .1 - 1e-12,
      `insufficient exposed stone at ${rock.x}, ${rock.z}`);
  }
});
