import test from "node:test";
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { chromium } from "playwright-core";

async function soundPage(t) {
  const installed = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const shell = installed && globSync(installed + "/chromium_headless_shell-*/**/chrome-headless-shell")[0];
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || shell,
    channel: process.env.CHROME_BIN || shell ? undefined : "chrome",
    args: ["--enable-unsafe-webgpu", "--enable-unsafe-swiftshader", "--use-angle=swiftshader",
      "--use-vulkan=swiftshader", "--enable-features=Vulkan", "--disable-vulkan-surface",
      "--autoplay-policy=user-gesture-required"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 200 }, hasTouch: true });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    const { pathname } = new URL(route.request().url());
    if (!/^\/(index\.html|src\/[a-z]+\.(css|js))$/.test(pathname)) return route.abort();
    return route.fulfill({ path: pathname.slice(1) });
  });

  // Tap the actual destination connections without replacing the browser's
  // audio implementation. AnalyserNode reports samples even on headless CI.
  await page.addInitScript(() => {
    window.outputs = [];
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...args) {
      if (target === this.context.destination && this.context instanceof AudioContext) {
        const meter = this.context.createAnalyser();
        connect.call(this, meter);
        window.outputs.push(meter);
      }
      return connect.call(this, target, ...args);
    };
    window.audible = () => outputs.filter(meter => {
      const samples = new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(samples);
      return meter.context.state === "running" && samples.some(s => Math.abs(s) > .001);
    }).length;
  });

  return { page, errors };
}

test("unmuting a calm bookmark leaves the old wind silent", async t => {
  const { page, errors } = await soundPage(t);
  await page.goto("http://127.0.0.1/index.html?clean&t=0&wind=25");
  await page.waitForFunction(() => window.beachReady);
  const canvas = page.locator("canvas");
  await canvas.click();
  await page.waitForFunction(() => audible() === 1);
  await canvas.click();
  await page.waitForFunction(() => outputs[0].context.state === "suspended");
  const pausedAt = await page.evaluate(() => {
    window.beforeCalm = window.beachSwash;
    const wind = document.querySelector("#wind");
    wind.value = "0";
    wind.dispatchEvent(new Event("input"));
    return outputs[0].context.currentTime;
  });
  await page.waitForFunction(() => window.beachReady && window.beachSwash !== window.beforeCalm);
  await canvas.click();
  // Flush the analyser's pre-mute samples, well inside the old wind release.
  await page.waitForFunction(time => outputs[0].context.currentTime >= time + .1, pausedAt);
  assert.equal(await page.evaluate(() => audible()), 0);
  assert.deepEqual(errors, []);
});

test("the first tap or click starts spatial beach sound and mute sticks", { timeout: 60000 }, async t => {
  const { page, errors } = await soundPage(t);
  const canvas = page.locator("canvas");
  const button = page.locator("#sound");
  for (const gesture of ["tap", "click"]) {
    const hidden = gesture === "click";
    await page.goto("http://127.0.0.1/index.html" + (hidden ? "?clean&t=0" : ""));
    await page.waitForFunction(() => window.beachReady);
    await page.keyboard.press("c");
    assert.equal(await page.evaluate(() => outputs.length), 0);
    await canvas[gesture]({ position: { x: 225, y: 100 } });
    await page.waitForFunction(() => audible() > 0);
    if (hidden) {
      // Bookmarks keep the wind but have no new water impacts.
      assert.equal(await page.evaluate(() => audible()), 1);
      await canvas.click();
      await page.waitForFunction(() => outputs[0].context.state === "suspended");
      await canvas.tap();
      await page.waitForFunction(() => audible() > 0);
      // Isolate the air by changing the weather on the paused scene.
      await page.locator("#wind").evaluate(input => {
        input.value = "0";
        input.dispatchEvent(new Event("input"));
      });
      await page.waitForFunction(() => window.beachReady && audible() === 0);
      continue;
    }
    // The retreat joins wind, breaking water and wash as the sheet drains.
    await page.waitForFunction(() => audible() === 4);
    assert.equal(await button.innerText(), "Mute");
    await button.click();
    await page.waitForFunction(() => outputs[0].context.state === "suspended");
    await canvas.click({ position: { x: 225, y: 100 } });
    assert.equal(await page.evaluate(() => outputs[0].context.state), "suspended");
    assert.equal(await button.innerText(), "Unmute");
    await page.keyboard.press("m");
    await page.waitForFunction(() => audible() > 0);
    assert.equal(await page.evaluate(() => new Set(outputs.map(m => m.context)).size), 1);
  }
  assert.deepEqual(errors, []);

  // Render each voice alone in Chromium's actual HRTF graph. Compare
  // signal energy as the source grows louder and crosses the listener.
  const energies = await page.evaluate(async () => {
    const { createSurf } = await import("/src/audio.js");
    const result = {};
    for (const name of ["breaker", "wash", "stones", "wind"]) {
      const rate = 44100;
      const context = new OfflineAudioContext(2, 3 * rate, rate);
      const play = createSurf(context);
      const off = { level: 0 };
      const quiet = { breaker: off, wash: off, stones: off, wind: off };
      play(quiet, 0);
      play({ ...quiet, [name]: { level: .2, position: [-2, 0, 0] } }, .25);
      play({ ...quiet, [name]: { level: .9, position: [2, 0, 0] } }, 1.5);
      const buffer = await context.startRendering();
      function energy(channel, start, end) {
        const samples = buffer.getChannelData(channel).subarray(rate * start, rate * end);
        return samples.reduce((sum, x) => sum + x * x, 0) / samples.length;
      }
      result[name] = [0, 1].map(ch => [energy(ch, 0, .2), energy(ch, .6, 1.4), energy(ch, 2, 3)]);
    }
    return result;
  });
  for (const [name, [left, right]] of Object.entries(energies)) {
    assert.equal(left[0] + right[0], 0, name);
    assert.ok(left[1] > 0 && left[1] > right[1], name + " on the left");
    assert.ok(right[2] > left[2] && right[2] > 4 * left[1], name + " louder on the right");
  }
});
