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
    this.retry = 5;
    this.restart();
  }

  restart() {
    this.frames = this.missed = this.elapsed = 0;
    this.smooth = this.slow = 0;
  }

  sample(ms) {
    if (this.software || !this.automatic || ms <= 0) return;
    this.frames++;
    this.elapsed += ms;
    if (ms > this.interval * 1.4) this.missed++;
    if (this.elapsed < 1000 - 1e-6) return;

    const misses = this.missed / this.frames;
    const average = this.elapsed / this.frames;
    this.frames = this.missed = this.elapsed = 0;
    this.slow = misses > 0.1 || average > this.interval * 1.12 ? this.slow + 1 : 0;
    this.smooth = misses < 0.03 && average < this.interval * 1.05 ? this.smooth + 1 : 0;

    // Vsync hides spare capacity. Probe one step and space out failed probes.
    if (this.slow >= 2 && this.tier > 0) {
      this.tier--;
      this.retry = Math.min(120, this.retry * 2);
      this.restart();
    } else if (this.smooth >= this.retry && this.tier < tiers.length - 1) {
      this.tier++;
      this.restart();
    } else if (this.smooth >= 5 && this.tier === tiers.length - 1) {
      this.retry = 5;
    }
  }
}
