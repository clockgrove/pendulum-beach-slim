import { bedHeight, rocksNear } from "./terrain.js";
import { incomingModes } from "./sea.js";

// Cell centres in metres. A row runs uphill. The offshore face sits just
// inside the fully displaced ocean mesh.
export const grid = { width: 112, rows: 160, dx: .15, dz: .2, x0: -9.45 };
const { width, rows, dx, dz, x0 } = grid;
const size = width * rows;
const gravity = 9.81;
const step = 1 / 60;

function fields() {
  return {
    h: new Float64Array(size), u: new Float64Array(size),
    v: new Float64Array(size), breaking: new Float64Array(size),
  };
}

// An open sea face, reflecting sides and a closed upper beach. Use a
// hydrostatically reconstructed local Lax-Friedrichs flux. At a step only
// water ABOVE the higher bed can cross. The missing column pressure acts
// on the step, preserving a resting lake even across partially dry cells.
class Stretch {
  constructor(modes, first, time) {
    this.modes = modes;
    this.first = first;
    this.z0 = first * dz;
    this.time = time;
    this.bed = new Float64Array(size);
    this.state = fields();
    this.next = fields();
    this.weight = new Float64Array(rows);
    this.exchange = 0;
    this.fill();
  }

  fill() {
    const rocks = rocksNear(this.z0 + rows * dz / 2);
    for (let j = 0; j < rows; j++) {
      const z = this.z0 + j * dz;
      for (let i = 0; i < width; i++) {
        const x = x0 + i * dx;
        const n = j * width + i;
        let bed = bedHeight(x, z);
        for (const rock of rocks) {
          if (Math.abs(z - rock.z) > rock.rz) continue;
          const r2 = ((x - rock.x) / rock.rx) ** 2 + ((z - rock.z) / rock.rz) ** 2;
          if (r2 < 1) bed = Math.max(bed, rock.base + rock.height * .9 * (1 - r2 ** 2));
        }
        this.bed[n] = bed;
        this.state.h[n] = Math.max(0, -bed);
        this.state.u[n] = this.state.v[n] = this.state.breaking[n] = 0;
      }
    }
  }

  // Linear incoming long-wave characteristic, limited in the shoals.
  // Outgoing modes do not drive the beach. Keep the outflow free.
  incident(z) {
    let height = 0;
    for (const m of this.modes) {
      if (m.kx <= 0) continue;
      const c = Math.cos(m.kx * (x0 - dx / 2) + m.kz * (z + 7.31) +
        m.phase - this.time * m.omega);
      height += m.amplitude * (c + .22 * (c * c - .5));
    }
    return .215 * Math.tanh(height / .62);
  }

  sweep(across, dt) {
    const stride = across ? 1 : width;
    const count = across ? width : rows;
    const lines = across ? rows : width;
    const ratio = dt / (across ? dx : dz);
    const { state, next, bed } = this;
    const u = across ? state.u : state.v, v = across ? state.v : state.u;
    const un = across ? next.u : next.v, vn = across ? next.v : next.u;
    let maxSpeed = 0;
    for (let line = 0; line < lines; line++) {
      let n = across ? line * width : line;
      let h = state.h[n], speed = u[n], cross = v[n], floor = bed[n];
      let mass = 0, momentum = .5 * gravity * h * h, lateral = 0;
      if (across && floor < -.24) {
        const eta = this.incident(this.z0 + line * dz);
        const still = -floor;
        const c = Math.sqrt(gravity * still);
        // Match the incoming characteristic u + g*eta/c. Allow reflected
        // waves to leave through the other characteristic.
        const incoming = 2 * gravity * eta / c;
        const boundarySpeed = .5 * (incoming + speed - gravity * (h - still) / c);
        const column = Math.max(0, still + (incoming - boundarySpeed) * c / gravity);
        mass = boundarySpeed * (boundarySpeed > 0 ? still : h);
        momentum = mass * boundarySpeed + .5 * gravity * column * column;
        lateral = mass * (mass > 0 ? 0 : cross);
        this.exchange += dt * dz * mass * this.weight[line];
      }
      for (let i = 0; i < count; i++, n += stride) {
        // A completely dry stencil has no pressure or transport.
        if (!h && !mass && (i === count - 1 || !state.h[n + stride])) {
          next.h[n] = un[n] = vn[n] = next.breaking[n] = 0;
          floor = bed[n + stride];
          continue;
        }
        const wall = i === count - 1;
        const k = wall ? n : n + stride;
        const right = state.h[k], other = wall ? -speed : u[k];
        const rise = bed[k] - floor;
        const a = Math.max(0, h - Math.max(0, rise));
        const b = Math.max(0, right + Math.min(0, rise));
        const signal = Math.max(Math.abs(speed) + Math.sqrt(gravity * a),
          Math.abs(other) + Math.sqrt(gravity * b));
        const leftFlux = .5 * a * (speed + signal);
        const rightFlux = .5 * b * (other - signal);
        const flux = leftFlux + rightFlux;
        // In the overlap a face transfers volume from a row counted
        // with one weight to its neighbour counted with another.
        if (!across && !wall && this.weight[i + 1] !== this.weight[i]) {
          this.exchange += dt * dx * flux * (this.weight[i + 1] - this.weight[i]);
        }
        const pressure = .25 * gravity * (b * b - a * a);
        const normal = leftFlux * speed + rightFlux * other;
        const tangent = leftFlux * cross + rightFlux * v[k];
        const depth = h + ratio * (mass - flux);
        const force = momentum - normal - pressure - .5 * gravity * h * h;
        next.h[n] = depth;
        let ux = 0, uz = 0;
        if (depth > .0001) {
          ux = (h * speed + ratio * force) / depth;
          uz = (h * cross + ratio * (lateral - tangent)) / depth;
          // Semi-implicit quadratic bottom drag. Drying films lose momentum
          // quickly without deleting the last drops of water.
          if (!across) {
            const drag = 1 + dt * .012 * Math.sqrt(ux * ux + uz * uz) / depth;
            ux /= drag;
            uz /= drag;
          }
          maxSpeed = Math.max(maxSpeed, Math.max(Math.abs(ux), Math.abs(uz)) + Math.sqrt(gravity * depth));
        }
        un[n] = ux;
        vn[n] = uz;
        // A compressive front that is steep relative to its local water
        // column overturns. Carry the aeration forward as the bore decays.
        const drop = a - b;
        const bore = Math.max(0, Math.min(1, (drop - .09 * b - .004) * 23))
          * Math.min(1, Math.max(0, (speed - other) * 4));
        const foam = state.breaking[n];
        const upstream = speed > 0 ? (i ? n - stride : n) : k;
        next.breaking[n] = Math.max(bore, (foam + Math.abs(speed) * ratio *
          (state.breaking[upstream] - foam)) * (1 - dt * .52));
        mass = flux;
        momentum = normal - pressure + .5 * gravity * right * right;
        lateral = tangent;
        h = right;
        speed = other;
        cross = v[k];
        floor = bed[k];
      }
    }
    this.state = next;
    this.next = state;
    return maxSpeed;
  }

  advance(seconds) {
    // Each directional sweep has its own CFL limit. The inlet can raise
    // the speed above the still-water value even on the first step.
    while (seconds > 1e-10) {
      const remaining = Math.abs(seconds - step) < 1e-10 ? step : seconds;
      const dt = Math.min(step, remaining, .7 * dx / Math.max(6, this.signal ?? 0));
      const speed = this.sweep(true, dt);
      const substeps = Math.max(1, Math.ceil(dt * speed / (.7 * dz)));
      for (let i = 0; i < substeps; i++) this.signal = this.sweep(false, dt / substeps);
      seconds -= dt;
      this.time += dt;
    }
  }

  advanceTo(time) {
    const ticks = Math.round((time - this.time) / step);
    for (let i = 0; i < ticks; i++) this.advance(step);
  }
}

// Centres are 16 m apart. Each stretch contributes its inner 6 m on
// either side at full weight, then hands off over 4 m of shared bed.
// Both reflecting walls are at least 6 m outside the contributing area.
const stride = rows / 2;
const reach = stride * 5 / 8;
function weight(distance) {
  const d = Math.abs(distance);
  if (d < stride / 2) return 1 - weight(stride - d);
  const t = Math.max(0, (reach - d) / (2 * reach - stride));
  return t * t * (3 - 2 * t);
}

export class Swash {
  constructor(weather, along = 0, time = 0) {
    this.modes = incomingModes(weather);
    this.startTime = this.time = time;
    this.originRow = Math.round(along / dz) - stride;
    this.bands = new Map();
    this.bed = new Float64Array(size);
    this.state = fields();
    this.upload = new Float32Array(size * 8);
    this.frame = this.upload.subarray(0, size * 4);
    this.surface = this.upload.subarray(size * 4);
    this.follow(along);
    // Keep the starting view for exact return walks on a frozen clock.
    this.home = new Map(this.bands);
  }

  static playback(weather, along, seconds = 0) {
    return new Swash(weather, along, Math.min(-7, seconds - 5));
  }

  // Keep one stretch ahead of each end of the interval containing the
  // walker. A new stretch has 6 m (3.75 s at walking speed) to catch up
  // before its first nonzero weight. Prepare even when time is frozen.
  follow(along, frameSeconds) {
    const first = Math.round(along / dz) - stride;
    const position = (first - this.originRow) / stride;
    const low = Math.floor(position) - 1, high = Math.ceil(position) + 1;
    const budget = Math.max(1, Math.ceil((frameSeconds ?? .1) * 2.5 / step));
    // Rapid button presses can jump ahead of a warming stretch. Keep
    // the last complete view and discard obsolete preparation work.
    for (const [i, band] of this.bands) {
      if ((i < low || i > high) && !band.weight.some(Boolean)) this.bands.delete(i);
    }
    let ready = true;
    for (let i = low; i <= high; i++) {
      const start = this.originRow + i * stride;
      let band = this.bands.get(i);
      if (!band) {
        const home = this.home?.get(i);
        band = home && Math.abs(home.time - this.time) < 1e-8 ? home :
          new Stretch(this.modes, start, Math.max(this.startTime, this.time - 7));
        band.weight.fill(0);
        band.exchange = 0;
        this.bands.set(i, band);
      }
      if (this.time - band.time < step / 2) continue;
      const visible = Math.abs(start - first) < stride + reach;
      // Direct offline seeks can jump over the entire preparation zone.
      // The animation loop always supplies a frame interval and never waits.
      const target = visible && frameSeconds === undefined ? this.time :
        Math.min(this.time, band.time + budget * step);
      band.advanceTo(target);
      if (visible && this.time - band.time >= step / 2) ready = false;
    }
    if (!ready) return;
    for (const i of this.bands.keys()) {
      if (i < low || i > high) this.bands.delete(i);
    }
    if (this.first === first) return;
    this.first = first;
    this.z0 = first * dz;
    for (const band of this.bands.values()) {
      band.exchange = 0;
      for (let j = 0; j < rows; j++) {
        const row = band.first + j - first;
        band.weight[j] = row >= 0 && row < rows ? weight(j - stride) : 0;
      }
    }
    this.compose();
  }

  // Live frames and bookmarks cross exactly the same solver ticks.
  advanceTo(seconds) {
    const tick = Math.round((seconds - this.startTime) / step);
    const current = Math.round((this.time - this.startTime) / step);
    if (tick <= current) return;
    const elapsed = (tick - current) * step;
    for (const band of this.bands.values()) band.advanceTo(band.time + elapsed);
    this.time = this.startTime + tick * step;
    this.compose();
  }

  advance(seconds) {
    for (const band of this.bands.values()) band.advance(seconds);
    this.time += seconds;
    this.compose();
  }

  // Combine conserved quantities on the world lattice. A dry contributor
  // must not slow the flowing water on the other side of a join.
  compose() {
    const { h, u, v, breaking } = this.state;
    h.fill(0);
    u.fill(0);
    v.fill(0);
    breaking.fill(0);
    this.exchange = 0;
    for (const band of this.bands.values()) {
      this.exchange += band.exchange;
      const state = band.state;
      for (let j = 0; j < rows; j++) {
        const w = band.weight[j];
        if (!w) continue;
        let n = j * width;
        let k = (band.first + j - this.first) * width;
        for (let i = 0; i < width; i++, n++, k++) {
          this.bed[k] = band.bed[n];
          const depth = w * state.h[n];
          h[k] += depth;
          u[k] += depth * state.u[n];
          v[k] += depth * state.v[n];
          breaking[k] += w * state.breaking[n];
        }
      }
    }
    for (let i = 0; i < size; i++) {
      if (!h[i]) continue;
      u[i] /= h[i];
      v[i] /= h[i];
    }
  }

  // The same stable interleaved view goes to WebGPU and synchronous audio
  // readers. Its contents are valid until the next call.
  snapshot() {
    const { h, u, v, breaking } = this.state;
    const elevation = i => this.bed[i] + h[i];
    for (let i = 0; i < size; i++) {
      this.frame[4 * i] = h[i];
      this.frame[4 * i + 1] = u[i];
      this.frame[4 * i + 2] = v[i];
      this.frame[4 * i + 3] = breaking[i];

      // Mesh positions and normals use the same free surface. Use
      // one-sided differences at the four boundaries of the grid.
      const left = i % width ? i - 1 : i;
      const right = i % width < width - 1 ? i + 1 : i;
      const front = i < width ? i : i - width;
      const back = i < size - width ? i + width : i;
      this.surface[4 * i] = elevation(i);
      this.surface[4 * i + 1] = (elevation(right) - elevation(left)) / ((right - left) * dx);
      this.surface[4 * i + 2] = (elevation(back) - elevation(front)) / ((back - front) / width * dz);
      this.surface[4 * i + 3] = breaking[i];
    }
    return this.frame;
  }
}
