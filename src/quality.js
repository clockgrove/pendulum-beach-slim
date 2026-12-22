export const tiers = [
  { name: "Low", scale: 0.5 },
  { name: "Medium", scale: 0.75 },
  { name: "High", scale: 1 },
];

export function isSoftware(adapter) {
  const info = adapter.info ?? {};
  return Boolean(adapter.isFallbackAdapter || info.isFallbackAdapter ||
    /swiftshader|llvmpipe|lavapipe|software|basic render|\bwarp\b/i.test(
      [info.vendor, info.architecture, info.device, info.description].join(" ")
    ));
}

// Measure before submitting GPU work. A slow draw mustn't become the new target.
export function displayInterval(timestamps) {
  const gaps = timestamps.slice(1).map((t, i) => t - timestamps[i])
    .filter(ms => ms > 0).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] ?? 1000 / 60;
}

export class Quality {
  automatic = true;
  tier = tiers.length - 1;

  constructor(interval, software) {
    this.interval = interval;
    this.software = software;
    this.choose("auto");
  }

  choose(choice) {
    this.automatic = this.software || choice === "auto";
    this.tier = this.software ? 0 : this.automatic ? tiers.length - 1 : Number(choice);
    this.failures = tiers.map(() => 0);
    this.bestCost = tiers.map(() => Infinity);
    this.observed = this.interval;
    this.sinceCheck = 0;
    this.restart();
  }

  restart() {
    this.frames = this.missed = this.elapsed = this.matching = 0;
    this.smooth = this.slow = 0;
    this.costs = [];
    this.fasterBatch = false;
  }

  recalibrate(timestamps) {
    const interval = displayInterval(timestamps);
    if (Math.abs(interval / this.interval - 1) < 0.05) return;
    this.interval = interval;
    if (this.automatic) this.choose("auto");
  }

  get promotionBlocked() {
    return this.automatic && !this.software && this.failures[this.tier + 1] >= 3;
  }

  // At vsync the frame interval cannot tell us when the GPU gets faster.
  // Compare batches of queue completion times at the same resolution tier.
  recordCost(ms) {
    if (!this.promotionBlocked || ms <= 0) return;
    this.costs.push(ms);
    if (this.costs.length < 12) return;
    const batch = this.costs.sort((a, b) => a - b);
    this.costs = [];
    const best = this.bestCost[this.tier];
    if (!Number.isFinite(best)) {
      this.bestCost[this.tier] = batch[5];
      return;
    }
    // Require 10 of 12 completions to beat the old median twice in a row.
    // A failed probe then needs another sustained gain at this resolution.
    const faster = batch[9] < best;
    if (this.smooth >= 5 && faster && this.fasterBatch) {
      this.bestCost[this.tier] = batch[5];
      this.tier++;
      this.restart();
    } else {
      this.fasterBatch = faster;
    }
  }

  sample(ms) {
    if (this.software || !this.automatic || ms <= 0) return;
    if (!this.frames) this.candidate = ms;
    if (Math.abs(ms / this.candidate - 1) < 0.05) this.matching++;
    this.frames++;
    this.elapsed += ms;
    if (ms > this.interval * 1.4) this.missed++;
    if (this.elapsed < 1000 - 1e-6) return;

    const misses = this.missed / this.frames;
    const average = this.elapsed / this.frames;
    // Overload can mask a monitor switch at the same delivered frame rate.
    // Keep the recheck timer across tier changes, but only pause a steady view.
    this.sinceCheck += this.elapsed;
    const steady = this.frames >= 6 && this.matching > this.frames * 0.9;
    const checkDisplay = steady && Math.abs(this.candidate / this.interval - 1) > 0.08 &&
      (Math.abs(this.candidate / this.observed - 1) > 0.08 || this.sinceCheck >= 15000 - 1e-6);
    if (checkDisplay) this.sinceCheck = 0;
    if (steady) this.observed = this.candidate;
    this.frames = this.missed = this.elapsed = this.matching = 0;
    this.slow = misses > 0.1 || average > this.interval * 1.12 ? this.slow + 1 : 0;
    this.smooth = misses < 0.03 && average < this.interval * 1.05 ? this.smooth + 1 : 0;

    // Give each higher tier two timed recovery attempts after its first drop.
    if (this.slow >= 2 && this.tier > 0) {
      this.failures[this.tier] = Math.min(3, this.failures[this.tier] + 1);
      this.tier--;
      this.restart();
    } else if (this.smooth >= 5) {
      if (this.failures[this.tier]) {
        this.failures[this.tier] = 0;
        this.bestCost[this.tier - 1] = Infinity;
      }
      const higher = this.tier + 1;
      if (higher < tiers.length && !this.promotionBlocked && this.smooth >= 10 * this.failures[higher]) {
        this.tier++;
        this.restart();
      }
    }
    return checkDisplay;
  }
}
