import assert from "node:assert/strict";
import test from "node:test";
import { openScenePage } from "../smoke/webgpu-page.mjs";

async function openShore(t, query) {
  const page = await openScenePage(t, { width: 144, height: 96 });
  await page.addInitScript(() => {
    window.uploads = {};
    const queue = GPUQueue.prototype;
    const writeTexture = queue.writeTexture;
    queue.writeTexture = function (destination, data, layout, size) {
      const { texture, origin = {} } = destination;
      const { width, height, format } = texture;
      const channels = format === "rgba16float" ? 4 : 1;
      const pixels = window.uploads[format] ??= new Float16Array(width * height * channels);
      const x = origin.x ?? origin[0] ?? 0;
      const y = origin.y ?? origin[1] ?? 0;
      const rowLength = (size.width ?? size[0]) * channels;
      const source = new Float16Array(data.buffer ?? data, data.byteOffset);
      for (let row = 0; row < (size.height ?? size[1] ?? 1); row++) {
        const start = ((layout.offset ?? 0) + row * (layout.bytesPerRow ?? 0)) / 2;
        pixels.set(source.subarray(start, start + rowLength), ((y + row) * width + x) * channels);
      }
      return writeTexture.call(this, destination, data, layout, size);
    };
    const writeBuffer = queue.writeBuffer;
    queue.writeBuffer = function (buffer, offset, data, ...rest) {
      if (buffer.size === 64) window.uploads.view = data.slice();
      return writeBuffer.call(this, buffer, offset, data, ...rest);
    };
  });
  await page.goto("/index.html?" + query);
  await page.waitForFunction(() => window.beachReady);
  return page;
}

async function checkFrozenWater(page, wind) {
  const result = await page.evaluate(async (wind) => {
    const { createSwash } = await import("/src/swash.js");
    const { bedHeight } = await import("/src/terrain.js");
    const model = createSwash({ wind, direction: Math.PI / 4, seed: 65 });
    const expected = model.frame(1.25);
    const { width, height, x, z, spacing, data, bed } = window.beachSwash;
    const { view, rgba16float, r16float } = window.uploads;
    let dryRock = false;
    const matchesBed = bed.every((elevation, i) => {
      const sand = bedHeight(x + (i % width) * spacing, z + Math.floor(i / width) * spacing);
      const dry = data[4 * i] < 0.001;
      if (dry && elevation > sand + 0.01) dryRock = true;
      return elevation === expected.bed[i] &&
        r16float[i] === Math.f16round(dry ? sand : elevation);
    });
    return {
      dryRock,
      matchesBed,
      size: width * height * 4 === data.length && data.length === expected.data.length,
      matchesFlow: data.every((v, i) =>
        v === expected.data[i] && rgba16float[i] === Math.f16round(v)),
      matchesView: view[2] === 1.25 && view[10] === Math.fround(x) && view[11] === Math.fround(z),
      matchesWeather: view[3] === 65 && view[12] === wind && view[13] === Math.fround(Math.PI / 4),
    };
  }, wind);
  assert.deepEqual(result, {
    dryRock: true,
    matchesBed: true,
    size: true,
    matchesFlow: true,
    matchesView: true,
    matchesWeather: true,
  });
}

test("frozen benchmark and redraws keep sound, water textures and pixels in sync", async (t) => {
  const page = await openShore(t, "wind=11&direction=45&seed=A&t=1.25&bench=1");
  await checkFrozenWater(page, 11);
  await page.evaluate(() => { window.before = structuredClone(window.beachSwash); });
  const standing = await page.screenshot();
  for (const preset of [-1, 0]) {
    await page.evaluate(() => document.querySelector("#crouch").click());
    await page.waitForFunction((value) => window.uploads.view[14] === value, preset);
    assert.ok(await page.evaluate(() => {
      const field = window.beachSwash;
      return Object.entries(window.before).every(([key, value]) =>
        ArrayBuffer.isView(value)
          ? value.length === field[key].length && value.every((v, i) => v === field[key][i])
          : value === field[key]);
    }));
    assert.equal(standing.equals(await page.screenshot()), preset === 0);
  }

  await page.keyboard.press("Shift");
  await page.getByLabel("Wind speed").press("End");
  await page.waitForFunction(() => window.beachReady);
  await checkFrozenWater(page, 30);
  assert.ok(await page.evaluate(() =>
    window.beachSwash.data.some((v, i) => v !== window.before.data[i])));
});

test("live draws refresh the same sound buffers and upload the moving water", async (t) => {
  const page = await openShore(t, "wind=9");
  await page.evaluate(() => {
    const { data } = window.beachSwash;
    window.before = { data, snapshot: data.slice(), time: window.uploads.view[2] };
  });
  await page.waitForFunction(() => window.uploads.view[2] > window.before.time + 0.05);
  assert.ok(await page.evaluate(() => {
    const { data } = window.beachSwash;
    return data === window.before.data &&
      data.some((v, i) => v !== window.before.snapshot[i]) &&
      data.every((v, i) => window.uploads.rgba16float[i] === Math.f16round(v));
  }));
});

test("slow and hidden frames advance shore and open sea time while limiting walking", async (t) => {
  const page = await openShore(t, "study=barnacles");
  for (const [query, preset] of [["study=barnacles", 0], ["view=sea", 1], ["view=open-sea-glitter", 2]]) {
    if (preset) {
      await page.goto("/index.html?" + query);
      await page.waitForFunction(() => window.beachReady);
    }
    const { start, slow, resumed } = await page.evaluate(async () => {
      // Take over frame scheduling after the browser has calibrated and drawn.
      const next = new Promise(requestAnimationFrame);
      let frame;
      window.requestAnimationFrame = (callback) => { frame = callback; };
      const now = await next;
      const start = window.uploads.view;
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
      document.querySelector("#crouch").click();
      await frame(now + 200);
      const slow = window.uploads.view;
      document.dispatchEvent(new Event("visibilitychange"));
      await frame(now + 1200);
      return { start: [...start], slow: [...slow], resumed: [...window.uploads.view] };
    });
    assert.equal(start[14], preset);
    assert.equal(slow[14], preset || -1);
    assert.ok(Math.abs(slow[2] - start[2] - 0.2) < 1e-5);
    assert.ok(Math.abs(slow[7] - start[7] - 0.16) < 1e-5);
    assert.ok(Math.abs(resumed[2] - slow[2] - 1) < 1e-5);
    assert.equal(resumed[7], slow[7]);
  }
});
