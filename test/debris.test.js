import { bedHeight } from "../src/terrain.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { detailCamera, shingle } from "../src/debris.js";

test("the shell pocket straddles the bed and stays clear of the walking line", () => {
  for (const {
    center: [x, height],
    radii: [a, h, b],
  } of shingle) {
    assert.ok(x - Math.max(a, b) > 0);
    assert.ok(height < 0 && height + h > 0);
  }
});

test("the study looks down on the ribbed shell with a white valve behind and to the right", () => {
  const { x, y, z, pitch } = detailCamera;
  const [shell, stone, white] = shingle;
  assert.equal(shell.kind, "cockle");
  assert.equal(white.kind, "valve");
  assert.equal(stone.kind, "stone");
  const bedZ = z - (y - bedHeight(x, z)) / Math.tan(pitch);
  assert.ok(
    Math.hypot(x - shell.center[0], bedZ - shell.center[2]) < shell.radii[0],
  );
  assert.ok(
    white.center[0] > shell.center[0] && white.center[2] > shell.center[2],
  );
  assert.ok(
    stone.center[0] < shell.center[0] && stone.center[2] < shell.center[2],
  );
});
