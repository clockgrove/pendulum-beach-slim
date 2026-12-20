import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";

test("the Web Audio mix responds to each source, the listener and mute", async (t) => {
  const browser = await chromium.launch({ args: ["--js-flags=--random-seed=42"] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const code = await readFile(new URL("../src/beach-audio.js", import.meta.url), "base64");
  const results = await page.evaluate(async (code) => {
    const { createBeachAudio } = await import(`data:text/javascript;base64,${code}`);
    const rate = 24000;
    const kinds = ["break", "wash", "pebbles", "wind"];
    const strip = kinds.slice(0, 3);
    const sources = [...strip, ...strip, ...strip, "wind"].map((kind) => ({
      kind,
      level: 0,
      x: 2,
      y: 0,
      z: 0,
    }));
    const home = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
    const turned = { ...home, x: 2, z: -2, yaw: Math.PI / 2 };
    const context = new OfflineAudioContext(2, 25 * rate, rate);
    const mix = createBeachAudio(context);
    mix.update(sources, home);
    function at(time, change, pose = home) {
      context.suspend(time).then(() => {
        change();
        mix.update(sources, pose);
        context.resume();
      });
    }
    for (const [i, kind] of kinds.entries()) {
      const start = 1 + i * 5;
      const source = sources.find((source) => source.kind === kind);
      const level = (value) => () => {
        source.level = value;
      };
      at(start, level(1));
      at(start + 1, level(0.2));
      at(start + 2, level(1), turned);
      at(start + 3, level(1), { ...turned, y: 50 });
      at(start + 4, level(0));
    }
    at(21, () => {
      for (const source of sources) source.level = 1;
    });
    at(22, () => mix.setMuted(true));
    at(23, () => mix.setMuted(false));
    const audio = await context.startRendering();
    function measure(start, end, channel = 1) {
      const data = audio.getChannelData(channel).subarray(start * rate, end * rate);
      let sum = 0;
      let diff = 0;
      let quiet = 0;
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        sum += data[i] ** 2;
        peak = Math.max(peak, Math.abs(data[i]));
        if (i > 0) diff += (data[i] - data[i - 1]) ** 2;
        if (data[i] === 0) quiet++;
      }
      return { rms: Math.sqrt(sum / data.length), brightness: diff / sum, quiet, peak };
    }
    return {
      silence: Math.max(measure(0, 1).peak, measure(0, 1, 0).peak),
      voices: kinds.map((kind, i) => {
        const start = 1 + i * 5;
        return {
          kind,
          onset: measure(start + 0.04, start + 0.2).rms,
          right: measure(start + 0.45, start + 1),
          left: measure(start + 0.45, start + 1, 0).rms,
          weak: measure(start + 1.45, start + 2).rms,
          turned: measure(start + 2.45, start + 3, 0).rms,
          opposite: measure(start + 2.45, start + 3).rms,
          far: measure(start + 3.45, start + 4, 0).rms,
          stopped: measure(start + 4.5, start + 5, 0).rms,
        };
      }),
      peak: measure(21, 22).peak,
      muted: Math.max(measure(22.5, 23).peak, measure(22.5, 23, 0).peak),
      restored: measure(23.5, 24).rms,
    };
  }, code);
  assert.equal(results.silence, 0);
  for (const { kind, right, left, weak, turned, opposite, far, stopped } of results.voices) {
    assert.ok(right.rms > 0.001 && right.rms > 5 * left, kind);
    assert.ok(weak > 0 && weak < 0.5 * right.rms, kind);
    assert.ok(turned > 0.001 && turned > 5 * opposite, kind);
    assert.ok(far > 0 && far < 0.5 * turned, kind);
    assert.ok(stopped < 1e-7, kind);
  }
  const [wave, wash, pebbles, wind] = results.voices;
  assert.ok(wave.onset > 1.3 * wave.right.rms);
  assert.ok(wave.right.brightness < wind.right.brightness);
  assert.ok(wind.right.brightness < wash.right.brightness);
  assert.ok(pebbles.right.quiet > 100);
  assert.ok(results.peak < 1);
  assert.ok(results.muted < 1e-7);
  assert.ok(results.restored > 0.001);
});
