import { bedHeight } from "./terrain.js";
import { rocks } from "./rocks.js";

const width = 128;
const height = 128;
const spacing = 0.2;
const x = -12;
const size = width * height;
const cameraRow = 56;
const gravity = 9.81;
const ticks = 60;
const filmDepth = 0.004; // Match the wet/dry contour in strand.
const drainTicks = 4 * ticks;

// Match the f32 seed bitcast, hash, wind frame and travelling modes of seaSurface.
function spectrum(wind, direction, seed) {
  const bits = new Uint32Array(new Float32Array([seed]).buffer)[0];
  const energy = 0.08 + (1.84 * wind) / (wind + 7);
  const stretch = 1 / (0.65 + 0.35 * energy);
  const c = Math.cos(direction);
  const s = Math.sin(direction);
  return [
    [0.3721, -0.095, 2.563, 0.2],
    [0.5248, -0.247, 0.408, 0.168],
    [0.8869, -0.0133, 1.438, 0.113],
    [1.2668, -0.2436, 4.794, 0.066],
    [1.62, 0.68, 0, 0.028],
    [2.49, -1.01, 0, 0.017],
    [3.47, 1.74, 0, 0.011],
    [4.12, -3.21, 0, 0.008],
  ].map(([a, b, offset, amplitude], i) => {
    let n = Math.imul(i % 4, 1597334677) + Math.imul(i >> 2, 3812015801);
    n = Math.imul(n ^ bits, 2246822519);
    n = Math.imul(n ^ (n >>> 16), 3266489917);
    const phase = offset + (6.283185 * ((n ^ (n >>> 13)) >>> 0)) / 4294967296;
    const scale = i < 4 ? stretch : 1;
    const k = scale * Math.hypot(a, b);
    const kx = scale * (c * a - s * b);
    const kz = scale * (s * a + c * b);
    return {
      phase: phase + kx * (x - spacing),
      kz,
      omega: Math.sqrt(gravity * k),
      amplitude: energy * amplitude,
      normal: kx / k,
      along: kz / k,
    };
  }).filter((wave) => wave.normal > 0);
}

function ground(x, z) {
  let elevation = bedHeight(x, z);
  for (const rock of rocks) {
    const roof = rock.heightAt(x, z);
    if (roof !== null) elevation = Math.max(elevation, roof);
  }
  return elevation;
}

export function createSwash(options = {}) {
  return { frame: createWindow(options).frame };
}

function createWindow({ wind = 7, direction = 0, seed = 49 }) {
  const waves = spectrum(wind, direction, seed);
  const bed = new Float32Array(size);
  const data = new Float32Array(size * 4);
  const wetness = new Float32Array(size);
  // Flow displacement xz, then the stranded line's world x and concentration.
  const history = new Float32Array(size * 4);
  const result = { width, height, x, z: 0, spacing, bed, data, history, wetness, inflow: 0 };
  const reach = new Float32Array(height);
  const rim = new Float32Array(height);
  const advanceFrom = new Float32Array(height);
  const dx = new Float32Array(size);
  const dz = new Float32Array(size);
  const depth = new Float64Array(size);
  const film = new Float64Array(size);
  const vx = new Float64Array(size);
  const vz = new Float64Array(size);
  const foam = new Float64Array(size);
  const volume = new Float64Array(size);
  const mx = new Float64Array(size);
  const mz = new Float64Array(size);
  const bubbles = new Float64Array(size);
  let tick;
  let speed = 5;

  // Anchor replays to the original grid. Keep only the neighbours used by
  // the current window, so walking farther never grows the replay cache.
  let frozen;
  function frozenWindow(row, seconds) {
    const origin = Math.round(result.z / spacing);
    frozen ??= {
      row: origin, tiles: new Map(), data: data.slice(), history: history.slice(), wetness: wetness.slice(),
      reach: reach.slice(), rim: rim.slice(), advanceFrom: advanceFrom.slice(),
    };
    const tiles = new Map();
    const side = Math.sign(row - frozen.row);
    const stride = height / 2;
    function tile(start) {
      if (start === frozen.row) return frozen;
      if (!tiles.has(start)) {
        let cached = frozen.tiles.get(start);
        if (!cached) {
          const model = createWindow({ wind, direction, seed });
          const { data, history, wetness } = model.frame(seconds, (start + cameraRow) * spacing);
          cached = { data, history, wetness, reach: model.reach, rim: model.rim, advanceFrom: model.advanceFrom };
        }
        tiles.set(start, cached);
      }
      return tiles.get(start);
    }
    for (let r = 0; r < height; r++) {
      const world = row + r;
      const distance = side * (world - frozen.row - stride);
      const step = Math.max(0, Math.floor(distance / stride));
      const start = frozen.row + side * step * stride;
      const first = tile(start);
      // Retain the central half and cross-fade into the next interior
      // before the final eight rows affected most by the side wall.
      const t = Math.min(1, Math.max(0, (distance - step * stride - stride / 2) / (stride / 2 - 8)));
      const blend = t * t * (3 - 2 * t);
      const next = start + side * stride;
      const second = blend ? tile(next) : first;
      const a = first.data;
      const b = second.data;
      const rowA = world - start;
      const rowB = blend ? world - next : rowA;
      const offsetA = rowA * width * 4;
      const offsetB = rowB * width * 4;
      reach[r] = first.reach[rowA] * (1 - blend) + second.reach[rowB] * blend;
      rim[r] = first.rim[rowA] * (1 - blend) + second.rim[rowB] * blend;
      advanceFrom[r] = first.advanceFrom[rowA] * (1 - blend) + second.advanceFrom[rowB] * blend;
      for (let col = 0; col < width; col++) {
        const i = r * width + col;
        const j = offsetA + col * 4;
        const k = offsetB + col * 4;
        // Mix conserved quantities so a dry cell adds no momentum or foam.
        const left = a[j] * (1 - blend);
        const right = b[k] * blend;
        const h = left + right;
        result.inflow += (h - depth[i]) * spacing * spacing;
        bed[i] = ground(x + col * spacing, world * spacing);
        depth[i] = h;
        vx[i] = h ? (left * a[j + 1] + right * b[k + 1]) / h : 0;
        vz[i] = h ? (left * a[j + 2] + right * b[k + 2]) / h : 0;
        foam[i] = h ? (left * a[j + 3] + right * b[k + 3]) / h : 0;
        history[4 * i] = h ? (left * first.history[j] + right * second.history[k]) / h : 0;
        history[4 * i + 1] = h ? (left * first.history[j + 1] + right * second.history[k + 1]) / h : 0;
        history[4 * i + 2] = first.history[j + 2] * (1 - blend) + second.history[k + 2] * blend;
        history[4 * i + 3] = first.history[j + 3] * (1 - blend) + second.history[k + 3] * blend;
        // Exposed cells retain water in the sand even at zero sheet depth.
        const damp = (1 - blend) * first.wetness[j / 4] + blend * second.wetness[k / 4];
        film[i] = h >= filmDepth ? drainTicks : damp * drainTicks;
        speed = Math.max(speed, Math.hypot(vx[i], vz[i]) + Math.sqrt(gravity * h));
      }
    }
    frozen.tiles = tiles;
    result.z = row * spacing;
  }

  function place(row, shift, reset) {
    result.z = row * spacing;
    const count = Math.min(height, Math.abs(shift)) * width;
    // Count strips entering and leaving the moving control volume.
    const lost = shift > 0 ? 0 : size - count;
    if (!reset) {
      for (let i = lost; i < lost + count; i++) {
        result.inflow -= depth[i] * spacing * spacing;
      }
    }
    const start = shift > 0 ? size - count : 0;
    for (const field of [depth, vx, vz, foam, bed, film, history, reach, rim, advanceFrom]) {
      const offset = (count / size) * field.length;
      if (shift > 0) field.copyWithin(0, offset);
      else field.copyWithin(offset, 0);
    }
    for (let base = start; base < start + count; base += width) {
      const r = base / width;
      const worldRow = row + r;
      const neighbour = shift > 0 ? start - width : count;
      reach[r] = reset ? x : reach[neighbour / width];
      rim[r] = reset ? 0 : rim[neighbour / width];
      advanceFrom[r] = reset ? x : advanceFrom[neighbour / width];
      for (let col = 0; col < width; col++) {
        const i = base + col;
        bed[i] = ground(x + col * spacing, worldRow * spacing);
        const near = neighbour + col;
        const level = reset || !depth[near] ? 0 : depth[near] + bed[near];
        depth[i] = Math.max(0, level - bed[i]);
        const wet = !reset && depth[i] > 0;
        vx[i] = wet ? vx[near] : 0;
        vz[i] = wet ? vz[near] : 0;
        foam[i] = wet ? foam[near] : 0;
        history[4 * i] = wet ? history[4 * near] : 0;
        history[4 * i + 1] = wet ? history[4 * near + 1] : 0;
        history[4 * i + 2] = reset ? x : history[4 * near + 2];
        history[4 * i + 3] = reset ? 0 : history[4 * near + 3];
        film[i] = depth[i] >= filmDepth ? drainTicks : reset ? 0 : film[near];
        if (!reset) result.inflow += depth[i] * spacing * spacing;
      }
    }
  }

  // Hydrostatic reconstruction at the higher bed, then an HLL Riemann
  // flux. Remove each side's resting pressure to balance the bed slope.
  function face(i, j, across, left, u, v, air) {
    const step = i < 0 ? 0 : bed[j] - bed[i];
    const right = across ? vz[j] : vx[j];
    const normal = across ? v : u;
    // Sand rises just 11 mm per cell. A taller step is a rock face,
    // where even a completely blocked flux can entrain air on impact.
    if (step > 0.04 && normal > 0.1) {
      bubbles[i] += 2 * Math.min(step, left) * (normal - 0.1);
    } else if (step < -0.04 && right < -0.1) {
      bubbles[j] += 2 * Math.min(-step, depth[j]) * (-right - 0.1);
    }
    const a = Math.max(0, left - Math.max(0, step));
    const b = Math.max(0, depth[j] + Math.min(0, step));
    if (a + b === 0) return 0;
    const ca = Math.sqrt(gravity * a);
    const cb = Math.sqrt(gravity * b);
    const plus = Math.max(0, normal + ca, right + cb);
    const minus = Math.min(0, normal - ca, right - cb);
    const weight = plus / (plus - minus);
    const out = weight * a * (normal - minus);
    const back = (1 - weight) * b * (right - plus);
    const flux = out + back;
    const fx = out * u + back * vx[j];
    const fz = out * v + back * vz[j];
    const white = out * air + back * foam[j];
    const flowX = (i < 0 ? 0 : out * history[4 * i]) + back * history[4 * j];
    const flowZ = (i < 0 ? 0 : out * history[4 * i + 1]) + back * history[4 * j + 1];
    const head = 0.5 * gravity * (a * a - b * b);
    if (i >= 0) {
      volume[i] -= flux;
      mx[i] -= fx;
      mz[i] -= fz;
      bubbles[i] -= white;
      dx[i] -= flowX;
      dz[i] -= flowZ;
      (across ? mz : mx)[i] += (1 - weight) * head;
    }
    volume[j] += flux;
    mx[j] += fx;
    mz[j] += fz;
    bubbles[j] += white;
    dx[j] += flowX;
    dz[j] += flowZ;
    (across ? mz : mx)[j] += weight * head;
    return flux;
  }

  function advance(time, dt) {
    const ratio = dt / spacing;
    volume.fill(0);
    mx.fill(0);
    mz.fill(0);
    bubbles.fill(0);
    dx.fill(0);
    dz.fill(0);
    for (let row = 0; row < height; row++) {
      const z = result.z + row * spacing;
      let level = 0;
      let normal = 0;
      let along = 0;
      for (const wave of waves) {
        const eta = wave.amplitude * Math.cos(wave.phase + wave.kz * z - wave.omega * time);
        level += eta;
        normal += eta * wave.normal;
        along += eta * wave.along;
      }
      const start = row * width;
      const still = -bed[start];
      // Saturate the incoming swell in shallow water. Include the
      // second-order return current to avoid pumping water up the beach.
      const h = still + 0.6 * still * Math.tanh(level / (0.6 * still));
      const incident = 0.6 * still * Math.tanh(normal / (0.6 * still));
      const u = incident * Math.sqrt(gravity / still) * (2 - h / still);
      const v = along * Math.sqrt(gravity / still);
      result.inflow += face(-1, start, false, h, u, v, 0) * spacing * dt;
      for (let i = start; i < start + width; i++) {
        if (i + 1 < start + width) face(i, i + 1, false, depth[i], vx[i], vz[i], foam[i]);
        if (row + 1 < height) face(i, i + width, true, depth[i], vx[i], vz[i], foam[i]);
      }
    }

    speed = 5;
    for (let i = 0; i < size; i++) {
      const old = depth[i];
      const h = old + ratio * volume[i];
      depth[i] = h;
      film[i] = h >= filmDepth ? drainTicks : Math.max(0, film[i] - dt * ticks);
      if (h < 0.0002) {
        vx[i] = vz[i] = foam[i] = history[4 * i] = history[4 * i + 1] = 0;
        continue;
      }
      const u = (old * vx[i] + ratio * mx[i]) / h;
      const v = (old * vz[i] + ratio * mz[i]) / h;
      const velocity = Math.sqrt(u * u + v * v);
      const drag = 1 / (1 + (dt * 0.005 * velocity) / h);
      vx[i] = u * drag;
      vz[i] = v * drag;
      speed = Math.max(speed, velocity * drag + Math.sqrt(gravity * h));
      // Depth-limited breakers form on the rising face of a crest once
      // wave height exceeds ~0.78 of still depth. Carry the air downstream.
      const crest = h + bed[i] - 0.39 * Math.max(0, -bed[i]);
      const breaking = Math.max(0, Math.min(1, crest * 15, volume[i] * 12));
      foam[i] = Math.max(breaking, Math.min(1, ((old * foam[i] + ratio * bubbles[i]) / h) * (1 - 0.5 * dt)));
      // The same water flux transports the texture origin. Integrate the
      // local velocity and bound old displacements on long-running walks.
      history[4 * i] = Math.max(-20, Math.min(20, (old * history[4 * i] + ratio * dx[i]) / h + dt * vx[i]));
      history[4 * i + 1] = Math.max(-20, Math.min(20, (old * history[4 * i + 1] + ratio * dz[i]) / h + dt * vz[i]));
    }
  }

  function strandFoam() {
    const decay = 1 - 1 / (5 * ticks);
    for (let r = 0; r < height; r++) {
      const start = r * width;
      let i = start + width - 1;
      while (i > start && depth[i] < 0.005) i--;
      const fraction = i === start + width - 1 ? 0 : (depth[i] - 0.005) / (depth[i] - depth[i + 1]);
      const front = Math.fround(x + (i - start + fraction) * spacing);
      // Hold the turning point on retreat. A fresh run-up of one cell
      // can leave its own line even if it falls short of the old one.
      advanceFrom[r] = Math.min(front, advanceFrom[r]);
      if (front >= reach[r] || front - advanceFrom[r] > spacing) {
        reach[r] = front;
        // Concentrate a cell of bubbles into a narrow band on the sand.
        rim[r] = Math.min(1, 12 * foam[i]);
        advanceFrom[r] = front;
      } else {
        rim[r] *= decay;
      }
      const strength = rim[r] * Math.min(1, (reach[r] - front) / 0.05);
      // Each sample follows its nearest exposed line. A shorter run-up
      // leaves older bubbles in place until the front actually covers them.
      for (let col = 0; col < width; col++) {
        const j = 4 * (start + col) + 2;
        const previous = history[j];
        const px = x + col * spacing;
        if (previous > front && previous !== reach[r] && history[j + 1] > 0 &&
            (!strength || Math.abs(px - previous) < Math.abs(px - reach[r]))) {
          history[j + 1] *= decay;
        } else {
          history[j] = reach[r];
          history[j + 1] = strength;
        }
      }
    }
  }

  function frame(seconds, cameraZ = 0, paused = false) {
    // Fold times beyond the safe integer tick range before tick++ can stall.
    const target = Math.floor(seconds * ticks);
    const end = Math.abs(target) < Number.MAX_SAFE_INTEGER - 9 * ticks ? target : Math.floor((seconds % 86400) * ticks);
    const row = Math.round(cameraZ / spacing) - cameraRow;
    const shift = row - Math.round(result.z / spacing);
    const replay = paused && end === tick;
    if (!replay) frozen = undefined;
    const reset = tick === undefined || end < tick || end - tick > 2 * ticks ||
      (!replay && Math.abs(shift) >= height);
    if (reset) place(row, height, true);
    else if (Math.abs(shift) >= 8) {
      if (replay) frozenWindow(row, seconds);
      else place(row, shift, false);
    }
    if (reset) {
      // Start from the same initial state for frozen shots and continuous
      // playback through the first 12 seconds. Bound the cost of late seeks.
      tick = (end < 0 ? end : Math.max(0, end - 12 * ticks)) - 9 * ticks;
      result.inflow = 0;
      speed = 5;
    }
    while (tick < end) {
      // Bound the sum of the two directional Courant numbers below one.
      let remaining = 1 / ticks;
      while (remaining > 0) {
        const step = Math.min(remaining, (0.48 * spacing) / speed);
        advance((tick + 1) / ticks - remaining, step);
        remaining -= step;
      }
      strandFoam();
      tick++;
    }
    for (let i = 0; i < size; i++) {
      wetness[i] = film[i] / drainTicks;
      data[4 * i] = depth[i];
      data[4 * i + 1] = vx[i];
      data[4 * i + 2] = vz[i];
      data[4 * i + 3] = foam[i];
    }
    return result;
  }

  return { frame, reach, rim, advanceFrom };
}
