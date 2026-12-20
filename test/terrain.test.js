import assert from "node:assert/strict";
import test from "node:test";
import { bedHeight } from "../src/terrain.js";

test("the beach keeps its grade through the still waterline and below the wash", () => {
  for (const z of [-120, 0, 27]) {
    assert.equal(bedHeight(0, z), 0);
    for (const [x, height] of [
      [-20, -1.1],
      [-0.1, -0.0055],
      [0.1, 0.0055],
      [8, 0.44],
    ]) {
      assert.ok(Math.abs(bedHeight(x, z) - height) < 1e-9);
    }
  }
});
