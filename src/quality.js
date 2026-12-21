export const TIERS = [
  { name: "Low", scale: 0.5 },
  { name: "Medium", scale: 0.75 },
  { name: "High", scale: 1 },
];

export function estimateRefresh(intervalsMs) {
  const valid = intervalsMs.filter(ms => Number.isFinite(ms) && ms > 0);
  valid.sort((a, b) => a - b);
  return valid[Math.floor(valid.length / 2)] ?? 1000 / 60;
}

export function createQuality({ targetMs, software }) {
  const highest = TIERS.length - 1;
  let index = software ? 0 : highest;
  let auto = true;
  let frames = 0;
  let elapsed = 0;
  let work = 0;
  let smoothWindows = 0;
  let improvedMs = 0;
  let smoothMs = 0;
  const probeCost = TIERS.map(() => Infinity);
  let changedTicks = 0;
  let calibration;
  let cooldownMs = 0;

  function resetWindow() {
    frames = elapsed = work = 0;
  }

  function resetRecovery() {
    smoothWindows = improvedMs = smoothMs = 0;
  }

  function resetHistory() {
    resetWindow();
    resetRecovery();
    probeCost.fill(Infinity);
    changedTicks = cooldownMs = 0;
    calibration = undefined;
  }

  function choose(tier) {
    if (software) return;
    auto = tier === null;
    if (!auto) index = tier;
    resetHistory();
  }

  // Observe every animation tick, including those where the GPU queue is full.
  // Return true to pause submissions for an unloaded refresh measurement.
  function measureRefresh(intervalMs) {
    if (software || !auto) return false;
    const changed = ms => Math.abs(ms / targetMs - 1) > 0.06;
    if (calibration) {
      calibration.push(intervalMs);
      if (calibration.length < 8) return true;
      const measured = estimateRefresh(calibration);
      calibration = undefined;
      if (changed(measured)) {
        targetMs = measured;
        resetHistory();
      } else {
        // Sustained missed ticks under load should not keep pausing the scene.
        cooldownMs = 30_000;
      }
      return false;
    }
    cooldownMs = Math.max(0, cooldownMs - intervalMs);
    changedTicks = !cooldownMs && changed(intervalMs) ? changedTicks + 1 : 0;
    if (changedTicks < 8) return false;
    changedTicks = 0;
    calibration = [];
    return true;
  }

  function sample(intervalMs, workMs) {
    if (software || !auto) return;

    // One long stall should count as one missed refresh.
    elapsed += Math.min(intervalMs, 2 * targetMs);
    work += Math.min(workMs, 2 * targetMs);
    if (++frames < 30) return;
    const cadence = elapsed / frames / targetMs;
    const meanWork = work / frames;
    const windowMs = elapsed;
    resetWindow();

    if (cadence > 1.08) {
      if (index > 0) index--;
      resetRecovery();
      return;
    }

    if (cadence > 1.04 || meanWork >= targetMs) {
      resetRecovery();
      return;
    }

    // Retry quickly after a large improvement, more cautiously after a small
    // one, and occasionally even if only the higher tier got cheaper.
    const previous = probeCost[index];
    smoothWindows = meanWork < previous * 0.85 ? smoothWindows + 1 : 0;
    improvedMs = meanWork < previous * 0.95 ? improvedMs + windowMs : 0;
    smoothMs += windowMs;
    if (smoothWindows < 3 && improvedMs < 15_000 && smoothMs < 240_000) return;
    resetRecovery();
    if (index > 0) probeCost[index - 1] = Infinity;
    if (index < highest) {
      probeCost[index] = meanWork;
      index++;
    }
  }

  return {
    get index() { return index; },
    get auto() { return auto; },
    choose,
    measureRefresh,
    sample,
  };
}
