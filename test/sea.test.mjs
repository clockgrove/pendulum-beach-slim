import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import sharp from "sharp";
import { openWebGPUPage } from "../smoke/webgpu-page.mjs";

const width = 384;
const height = 216;

async function openSea(t) {
  const page = await openWebGPUPage(t, {
    baseURL: "http://127.0.0.1",
    viewport: { width, height },
  });
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    const files = [
      "/index.html",
      "/style.css",
      "/src/debris.js",
      "/src/main.js",
      "/src/rocks.js",
      "/src/scene.js",
      "/src/terrain.js",
      "/src/quality.js",
    ];
    if (!files.includes(pathname)) return route.abort();
    return route.fulfill({
      path: fileURLToPath(new URL(".." + pathname, import.meta.url)),
    });
  });
  return async (view, wind, options = {}) => {
    const query = new URLSearchParams({ view, wind, t: 12, seed: 1, ...options });
    await page.goto("/index.html?" + query);
    await page.waitForFunction(() => window.beachReady);
    return sharp(await page.screenshot()).removeAlpha().raw().toBuffer();
  };
}

const foreground = 3 * width * (height / 2);

function waterColors(rgb) {
  let blue = 0;
  let green = 0;
  for (let i = foreground; i < rgb.length; i += 3) {
    const r = rgb[i];
    const g = rgb[i + 1];
    const b = rgb[i + 2];
    if (b > g + 20 && b > r + 40) blue++;
    if (g > r + 12 && g > b + 5) green++;
  }
  return { blue, green };
}

function roadWidth(rgb) {
  // The glitter study looks directly toward the sun. Ignore isolated outliers.
  const offsets = [];
  for (let i = foreground; i < rgb.length; i += 3) {
    if (rgb[i] > 115) offsets.push(Math.abs(((i / 3) % width) - width / 2));
  }
  assert.ok(offsets.length > 100, "expected a visible reflection");
  offsets.sort((a, b) => a - b);
  return offsets[Math.floor(offsets.length * 0.9)];
}

function meanChange(a, b) {
  let total = 0;
  for (let i = foreground; i < a.length; i++) {
    total += Math.abs(a[i] - b[i]);
  }
  return total / (a.length - foreground);
}

test("Wind shapes the swell and glitter", { timeout: 60_000 }, async (t) => {
  const frame = await openSea(t);
  const swell = await frame("sea", 7);
  const crosswind = await frame("sea", 7, { direction: 90 });
  const calm = await frame("sea", 2, { direction: 90 });
  const { blue, green } = waterColors(crosswind);
  assert.ok(blue > 1000 && green > 200, "blue sea and green swell faces");
  assert.ok(
    green > 2 * waterColors(calm).green,
    "steeper waves reveal more green",
  );

  assert.ok(
    meanChange(swell, crosswind) > 5,
    "wind direction changes the surface",
  );
  const later = { t: 12 + 1 / 30 };
  assert.ok(
    meanChange(swell, await frame("sea", 7, later)) > 1,
    "nearby waves move at 30 fps",
  );

  const still = await frame("open-sea-glitter", 2);
  const waves = await frame("open-sea-glitter", 7);
  const next = await frame("open-sea-glitter", 7, later);
  const spread = roadWidth(waves);
  assert.ok(spread < width / 6, "glitter leads toward the sun");
  assert.ok(spread > 1.2 * roadWidth(still), "wind broadens the glitter road");

  // At 216 px high the glitter camera's horizon falls at y = 71.
  for (let i = 3 * width * 72; i < 3 * width * 77; i++) {
    assert.ok(Math.abs(waves[i] - next[i]) <= 2, "stable horizon at 30 fps");
  }
  let sparkles = 0;
  for (let i = foreground; i < waves.length; i += 3) {
    const bright = Math.max(waves[i], next[i]) > 175;
    if (bright && Math.abs(waves[i] - next[i]) > 30) sparkles++;
  }
  assert.ok(sparkles > 20, "bright foreground facets sparkle as waves move");
});
