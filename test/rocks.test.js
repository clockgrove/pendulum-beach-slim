import assert from "node:assert/strict";
import test from "node:test";
import { rocks } from "../src/rocks.js";

test("the water query follows the fracture planes and curved flanks", () => {
  const reef = rocks.find((rock) => rock.s === 0);
  const height = (u, v) =>
    reef.heightAt(reef.x + reef.rx * u, reef.z + reef.rz * v);
  assert.ok(Math.abs(height(0, 0) - (reef.y + 0.86 * reef.ry)) < 1e-8);
  assert.ok(height(0.2, 0) < height(0, 0));
  assert.ok(
    Math.abs(
      height(0.8, 0.33) -
        (reef.y + Math.sqrt(1 - 0.8 ** 2 - 0.33 ** 2) * reef.ry),
    ) < 1e-8,
  );
  assert.ok(height(0, -0.82) > 0);
  assert.equal(height(0, -0.84), null);
  assert.equal(height(0.8, 0.8), null);
});

test("rocks emerge on both sides of the strand and leave room to walk", () => {
  assert.ok(rocks.some((rock) => rock.x < 0));
  assert.ok(rocks.some((rock) => rock.x > 0));
  for (const { x, y, z, rx, ry, rz, c, s, heightAt } of rocks) {
    assert.ok(Math.abs(x) > Math.hypot(rx * c, rz * s));
    assert.ok(y - ry < x * 0.055);
    assert.ok(heightAt(x, z) > Math.max(0, x * 0.055));
    assert.notEqual(heightAt(x - s * rz * 0.85, z + c * rz * 0.85), null);
    assert.equal(heightAt(x + s * rz * 0.85, z - c * rz * 0.85), null);
  }
});
