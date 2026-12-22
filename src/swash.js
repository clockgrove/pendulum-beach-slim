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
export class Swash {
  constructor(weather, along = 0, time = 0) {
    this.weather = weather;
    this.modes = incomingModes(weather);
    this.startTime = time;
    this.originRow = Math.round(along / dz) - rows / 2;
    this.bands = new Map();
    this.bed = new Float64Array(size);
    this.state = fields();
    this.next = fields();
    this.upload = new Float32Array(size * 8);
    this.frame = this.upload.subarray(0, size * 4);
    this.surface = this.upload.subarray(size * 4);
    this.z0 = this.originRow * dz;
    this.time = time;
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

  // Replay adjacent stretches on the original row lattice. One replay
  // supplies up to 32 m of walking, even with the clock stopped. Retain
  // only the two bands under the window and one for the return walk.
  band(first) {
    let band = this.bands.get(first);
    if (band) this.bands.delete(first);
    else band = new Swash(this.weather, (first + rows / 2) * dz, this.startTime);
    this.bands.set(first, band);
    if (this.bands.size > 3) this.bands.delete(this.bands.keys().next().value);
    band.advance(this.time - band.time);
    return band;
  }

  follow(along) {
    const first = Math.round(along / dz) - rows / 2;
    const shift = first - Math.round(this.z0 / dz);
    if (!shift) return;
    const entering = Math.min(rows, Math.abs(shift));
    for (const field of [this.bed, ...Object.values(this.state)]) {
      field.copyWithin(Math.max(0, -shift * width), Math.max(0, shift * width));
    }
    this.z0 = first * dz;
    const end = shift > 0 ? rows : entering;
    for (let j = end - entering; j < end;) {
      const start = this.originRow + Math.floor((first + j - this.originRow) / rows) * rows;
      const band = this.band(start);
      const offset = first + j - start;
      const count = Math.min(end - j, rows - offset);
      const slice = field => field.subarray(offset * width, (offset + count) * width);
      this.bed.set(slice(band.bed), j * width);
      for (const key of Object.keys(this.state)) {
        this.state[key].set(slice(band.state[key]), j * width);
      }
      j += count;
    }
    // A change of control volume starts a new exchange interval.
    this.exchange = 0;
  }

  // Bookmarks and live frames must cross exactly the same solver ticks.
  // Never insert a short numerical step at an arbitrary display boundary.
  static playback(weather, along, seconds = 0) {
    return new Swash(weather, along, Math.min(-7, seconds - 5));
  }

  advanceTo(seconds) {
    const tick = Math.round((seconds - this.startTime) / step);
    const current = Math.round((this.time - this.startTime) / step);
    for (let i = current; i < tick; i++) this.advance(step);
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
        this.exchange += dt * dz * mass;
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
