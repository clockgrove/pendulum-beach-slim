import { grid } from "./swash.js";

const { width, rows, x0, dx, dz } = grid;

// Accumulate power before taking a centre, so opposing currents don't
// cancel and a travelling front carries its sound along the strand.
function source() {
  return { power: 0, x: 0, y: 0, z: 0 };
}

function add(s, power, x, y, z) {
  s.power += power;
  s.x += x * power;
  s.y += y * power;
  s.z += z * power;
}

function surfSources(swash, along) {
  const breaker = source(), wash = source(), stones = source();
  if (!swash) return { breaker, wash, stones };
  const { frame, surface, z0 } = swash;
  for (let j = 0; j < rows; j++) {
    const z = z0 + j * dz;
    const distance = Math.abs(z - along);
    if (distance >= 12) continue;
    const area = dx * dz * (1 - distance / 12) ** 2;
    for (let i = 0; i < width; i++) {
      const k = 4 * (j * width + i);
      const h = frame[k];
      if (h < .0005) continue;
      const x = x0 + i * dx, y = surface[k];
      const u = frame[k + 1], v = frame[k + 2], breaking = frame[k + 3];

      // Breaking intensity includes old foam. Only the velocity drop
      // across a compressing front supplies fresh impact energy.
      if (breaking && i + 1 < width) {
        const drop = Math.max(0, u - frame[k + 5] - .04);
        const local = Math.min(1, (x - x0) / (-6 - x0));
        add(breaker, area * local * h * breaking * drop ** 2, x, y, z);
      }
      // Fade at both the drying edge and the deep end of the sheet.
      if (x < 0 || h >= .16) continue;
      const sheet = area * Math.min(1, h / .01) * (1 - h / .16);
      add(wash, sheet * (u * u + v * v), x, y, z);
      if (u < 0) add(stones, sheet * u * u, x, y, z);
    }
  }
  return { breaker, wash, stones };
}

// Project onto scene.js's right, up and forward axes. Web Audio's
// stationary listener faces -Z. All distances stay in metres.
export function soundFrame(swash, { x, y, z, yaw, pitch }, { wind, angle }) {
  const { breaker, wash, stones } = surfSources(swash, z);
  const ca = Math.cos(yaw), sa = Math.sin(yaw);
  const cb = Math.cos(pitch), sb = Math.sin(pitch);
  function voice(level, across, height, along) {
    const ahead = across * sa + along * ca;
    return {
      level,
      position: [across * ca - along * sa, height * cb - ahead * sb, -ahead * cb - height * sb],
    };
  }

  function water(s, knee) {
    const p = s.power;
    // Discard inaudible ripples before dividing by tiny weights.
    if (p < .001 * knee) return { level: 0 };
    return voice(p / (p + knee), s.x / p - x, s.y / p - y, s.z / p - z);
  }

  return {
    breaker: water(breaker, .014),
    wash: water(wash, 1.6),
    stones: water(stones, .5),
    // Incoming from upwind, opposite sea.js's windAxis.
    wind: voice(wind / 25, -4 * Math.cos(angle), 1, 4 * Math.sin(angle)),
  };
}
