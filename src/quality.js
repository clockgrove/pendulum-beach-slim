const tiers = ["low", "medium", "high"];
const firstProbe = 3;
const maxProbe = 120;
const cadenceTolerance = 0.04;
const cadenceFrames = 12;

export function isSoftwareAdapter(info = {}) {
  const { vendor, architecture, device, description } = info;
  return (
    Boolean(info.isFallbackAdapter) ||
    /swiftshader|llvmpipe|lavapipe|softpipe|software|basic render driver|\b(warp|cpu)\b/i.test(
      [vendor, architecture, device, description].join(" "),
    )
  );
}

export async function displayPeriod(requestFrame = requestAnimationFrame) {
  const samples = [];
  let last = await new Promise(requestFrame);
  while (samples.length < 9) {
    const now = await new Promise(requestFrame);
    samples.push(now - last);
    last = now;
  }
  return { targetMs: samples.sort((a, b) => a - b)[4], now: last };
}

export class QualityController {
  #software;
  #frozen;
  #stallMemory = 0;
  #offCadence = 0;
  #cadenceSamples = 0;
  #fastFrames = 0;
  #calibrationDelayMs = 0;
  #targetMs;
  #level;
  #automatic = true;
  #frames = 0;
  #elapsed = 0;
  #smoothWindows = 0;
  #timedFrames = 0;
  #timedMs = 0;
  #probeDelay = tiers.map(() => firstProbe);

  constructor({ software, targetMs, frozen = false }) {
    if (!(targetMs > 0 && Number.isFinite(targetMs))) {
      throw new RangeError("Expected a positive display interval");
    }
    this.#software = software;
    this.#frozen = frozen;
    this.#targetMs = targetMs;
    this.#level = software ? 0 : tiers.length - 1;
  }

  get tier() {
    return tiers[this.#level];
  }

  get automatic() {
    return this.#automatic;
  }

  select(mode) {
    if (mode !== "auto" && !tiers.includes(mode))
      throw new RangeError("Unknown tier");
    const before = this.tier;
    this.#automatic = mode === "auto";
    if (!this.#software) {
      if (!this.#automatic) this.#level = tiers.indexOf(mode);
      else if (this.#frozen) this.#level = tiers.length - 1;
    }
    if (before !== this.tier) this.#resetTiming();
    this.#probeDelay.fill(firstProbe);
    this.#reset();
  }

  get needsCalibration() {
    const faster =
      this.#cadenceSamples === cadenceFrames &&
      this.#fastFrames >= cadenceFrames / 2;
    return (
      this.#calibrationDelayMs === 0 &&
      (this.#offCadence === cadenceFrames || faster)
    );
  }

  recalibrate(targetMs) {
    // A selection or visibility change can interrupt the unloaded sample.
    if (!this.needsCalibration) return false;
    this.#resetCadence();
    if (
      !(targetMs > 0 && targetMs < 1000) ||
      Math.abs(targetMs / this.#targetMs - 1) <= cadenceTolerance
    ) {
      // Rate-limit pauses even if sustained load takes us through several tiers.
      this.#calibrationDelayMs = 30_000;
      return false;
    }
    this.#targetMs = targetMs;
    this.#probeDelay.fill(firstProbe);
    this.#reset();
    this.#resetTiming();
    return true;
  }

  #resetCadence() {
    this.#offCadence = 0;
    this.#cadenceSamples = 0;
    this.#fastFrames = 0;
  }

  #reset() {
    this.#stallMemory = 0;
    this.#resetCadence();
    this.#frames = 0;
    this.#elapsed = 0;
    this.#smoothWindows = 0;
  }

  #resetTiming() {
    this.#timedFrames = 0;
    this.#timedMs = 0;
  }

  sample(frameMs) {
    if (!(frameMs > 0 && Number.isFinite(frameMs))) {
      this.#reset();
      this.#resetTiming();
      return;
    }
    const before = this.tier;
    if (frameMs >= 1000) this.#reset();
    else this.#adapt(frameMs);
    // The interval ending on an automatic switch belongs to the old tier.
    if (before !== this.tier) {
      this.#resetTiming();
      return;
    }
    this.#timedFrames++;
    this.#timedMs += frameMs;
    if (this.#timedMs < 400) return;
    const average = this.#timedMs / this.#timedFrames;
    this.#resetTiming();
    return average;
  }

  #adapt(frameMs) {
    if (this.#software || !this.#automatic || this.#frozen) return;
    this.#calibrationDelayMs = Math.max(0, this.#calibrationDelayMs - frameMs);
    const deviation = frameMs / this.#targetMs - 1;
    this.#offCadence =
      Math.abs(deviation) > cadenceTolerance
        ? Math.min(cadenceFrames, this.#offCadence + 1)
        : 0;

    // A missed refresh at 120 Hz looks like an on-time frame at 60 Hz.
    if (this.#cadenceSamples === cadenceFrames) {
      this.#cadenceSamples = 0;
      this.#fastFrames = 0;
    }
    this.#cadenceSamples++;
    if (deviation < -cadenceTolerance) this.#fastFrames++;

    // Forgive one isolated stall, but count repeats across window boundaries.
    const windowFrames = Math.round(1000 / this.#targetMs);
    const stalled = frameMs > 2 * this.#targetMs;
    this.#elapsed +=
      stalled && !this.#stallMemory ? 2 * this.#targetMs : frameMs;
    this.#stallMemory = stalled
      ? 2 * windowFrames
      : Math.max(0, this.#stallMemory - 1);
    if (++this.#frames < windowFrames) return;
    const load = this.#elapsed / (this.#frames * this.#targetMs);
    this.#frames = 0;
    this.#elapsed = 0;

    // Leave a dead band for jitter. Only sustained near-vsync output earns a probe.
    this.#smoothWindows =
      load <= 1.015 ? Math.min(maxProbe, this.#smoothWindows + 1) : 0;
    if (load > 1.05 && this.#level > 0) {
      this.#level--;
    } else if (
      this.#level < tiers.length - 1 &&
      this.#smoothWindows >= this.#probeDelay[this.#level]
    ) {
      // Vsync hides spare capacity. Back off separately at each failed boundary.
      this.#probeDelay[this.#level] = Math.min(
        maxProbe,
        this.#probeDelay[this.#level] * 4,
      );
      this.#level++;
    } else {
      if (this.#level > 0 && this.#smoothWindows >= 10) {
        this.#probeDelay[this.#level - 1] = firstProbe;
      }
      return;
    }
    this.#reset();
  }
}
