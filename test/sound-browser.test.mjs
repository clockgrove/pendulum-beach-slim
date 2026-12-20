import assert from "node:assert/strict";
import test from "node:test";
import { openScenePage } from "../smoke/webgpu-page.mjs";

test("the first gesture starts the beach mix and only Sound restores it", { timeout: 60_000 }, async (t) => {
  const page = await openScenePage(t, { width: 480, height: 208 });
  await page.addInitScript(() => {
    // Keep the simulated gusts repeatable while sampling a live audio clock.
    let seed = 1;
    Math.random = () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };

    // Sum every feed to the speakers before measuring the stereo output.
    let output;
    window.peak = () => 0;
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...args) {
      if (target !== this.context.destination) return connect.call(this, target, ...args);
      if (!output) {
        const context = this.context;
        output = context.createGain();
        connect.call(output, target);
        const split = context.createChannelSplitter(2);
        output.connect(split);
        const channels = [0, 1].map((i) => {
          const analyser = context.createAnalyser();
          split.connect(analyser, i);
          return analyser;
        });
        const samples = new Float32Array(channels[0].fftSize);
        window.peak = (i) => {
          channels[i].getFloatTimeDomainData(samples);
          return Math.max(...samples);
        };
        const level = context.createAnalyser();
        level.fftSize = 32768;
        output.connect(level);
        const buffer = new Float32Array(level.fftSize);
        window.power = () => {
          level.getFloatTimeDomainData(buffer);
          return buffer.reduce((sum, sample) => sum + sample ** 2, 0) / buffer.length;
        };
        window.duration = buffer.length / context.sampleRate;
        window.clock = () => context.currentTime;
      }
      return connect.call(this, output, ...args);
    };
  });

  const sound = page.getByRole("button", { name: "Sound" });
  const quiet = () => page.waitForFunction(() => peak(0) < 1e-6 && peak(1) < 1e-6);
  const fromLeft = () =>
    page.waitForFunction(() => peak(0) > 0.001 && peak(0) > 3 * peak(1));

  // Let the ramps settle, then average four windows across the wind's flutter.
  async function rms() {
    const start = await page.evaluate(() => clock() + 0.2);
    let power = 0;
    for (let i = 1; i <= 4; i++) {
      await page.waitForFunction(({ start, i }) => clock() >= start + i * duration, { start, i });
      power += await page.evaluate(() => window.power());
    }
    return Math.sqrt(power / 4);
  }

  // With offshore wind the still swash leaves only wind on the right.
  await page.goto("/index.html?t=0&wind=15&direction=180");
  assert.ok(await page.evaluate(() => peak(0) === 0 && peak(1) === 0));
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 240, y: 130 }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await page.waitForFunction(
    () => window.beachReady && peak(1) > 0.001 && peak(1) > 3 * peak(0),
  );
  assert.equal(await sound.getAttribute("aria-pressed"), "true");

  await page.mouse.move(458, 130);
  await page.mouse.down();
  await page.mouse.move(22, 130);
  await page.mouse.up();
  await fromLeft();
  const wind = page.getByLabel("Wind speed");
  await wind.press("Home");
  await quiet();
  await wind.press("End");
  await fromLeft();

  const initial = await rms();
  assert.ok(initial > 0.001);
  for (let cycle = 0; cycle < 2; cycle++) {
    await sound.click();
    await quiet();
    await page.mouse.click(240, 130);
    const mutedAt = await page.evaluate(() => clock());
    await page.waitForFunction((start) => clock() > start + 0.2, mutedAt);
    assert.equal(await sound.getAttribute("aria-pressed"), "false");
    assert.ok(await page.evaluate(() => peak(0) < 1e-6 && peak(1) < 1e-6));
    await sound.press("Space");
    assert.equal(await sound.getAttribute("aria-pressed"), "true");
    await fromLeft();
    const ratio = (await rms()) / initial;
    // Two independent copies would increase RMS by a factor of sqrt(2).
    assert.ok(ratio > 0.75 && ratio < 1.25, `restored wind level: ${ratio}`);
  }

  await page.goto("/index.html");
  assert.equal(await sound.getAttribute("aria-pressed"), "false");
  await sound.click();
  await page.waitForFunction(() => peak(0) > 0.001);
  assert.equal(await sound.getAttribute("aria-pressed"), "true");
});

test("Space activates Sound without activating the movement buttons", async (t) => {
  const page = await openScenePage(t, { width: 480, height: 208 });
  await page.goto("/index.html?t=0");
  await page.waitForFunction(() => window.beachReady);
  await page.keyboard.press("Shift");
  await page.evaluate(() => {
    window.activations = [];
    document.addEventListener("click", (event) => activations.push(event.target.id));
  });
  for (const name of ["Crouch", "Walk forward", "Walk back", "Sound"]) {
    await page.getByRole("button", { name }).press("Space");
  }
  assert.deepEqual(await page.evaluate(() => activations), ["sound"]);
});

test("a failed initial audio update leaves Sound off and the scene usable", async (t) => {
  const page = await openScenePage(t, { width: 480, height: 208 });
  await page.goto("/index.html?t=0");
  await page.waitForFunction(() => window.beachReady);
  await page.keyboard.press("Shift");
  await page.evaluate(() => {
    const schedule = AudioParam.prototype.setTargetAtTime;
    AudioParam.prototype.setTargetAtTime = () => {
      AudioParam.prototype.setTargetAtTime = schedule;
      throw new Error("Audio automation failed");
    };
  });
  const warnings = [];
  page.on("console", (message) => {
    if (message.type() === "warning") warnings.push(message.text());
  });
  const sound = page.locator("#sound");
  await sound.click();
  assert.equal(await sound.getAttribute("aria-pressed"), "false");
  assert.equal(await sound.getAttribute("title"), "Enable sound");
  assert.ok(await sound.isHidden());
  assert.ok(warnings.some((text) => text.includes("Audio automation failed")));
  await page.getByRole("button", { name: "Crouch" }).click();
  assert.equal(await page.locator("#crouch").getAttribute("aria-pressed"), "true");
  assert.ok(await page.evaluate(() => window.beachReady));
});
