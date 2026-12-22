import { bedHeight, rocksNear } from "./terrain.js";
import { incomingModes } from "./sea.js";

// Cell centres in metres. A row runs uphill. The offshore face sits just
// inside the fully displaced ocean mesh.
export const grid = { width: 112, rows: 160, dx: .15, dz: .2, x0: -9.45 };
const { width, rows, dx, dz, x0 } = grid;
const size = width * rows;
const gravity = 9.81;
const step = 1 / 60;

// Each 80 m domain contains a complete 32 m window, even during the
// hand-off 10–14 m from its centre. Leave at least 10 m at either wall.
const span = 400;
const spacing = 120;
const transition = 20;

function fields(size) {
  return {
    h: new Float64Array(size), u: new Float64Array(size),
    v: new Float64Array(size), breaking: new Float64Array(size),
    foam: new Float32Array(size),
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
    this.bed = new Float64Array(span * width);
    this.state = fields(span * width);
    this.next = fields(span * width);
    this.reach = new Float32Array(span);
    this.residue = new Float32Array(span);
    this.sea = new Float64Array(span);
    this.lateral = new Float64Array(span + 1);
    this.filled = 0;
    this.rocks = rocksNear(this.z0 + span * dz / 2);
  }

  // Amortise bed queries as well as replay. On this grid, preparing
  // twenty terrain rows costs about as much as one simulation tick.
  prepare(time, budget) {
    const end = Math.min(span, this.filled + 20 * budget);
    const setup = (end - this.filled) / 20;
    for (let j = this.filled; j < end; j++) {
      const z = (this.first + j) * dz;
      for (let i = 0; i < width; i++) {
        const x = x0 + i * dx;
        const n = j * width + i;
        let bed = bedHeight(x, z);
        for (const rock of this.rocks) {
          if (Math.abs(z - rock.z) > rock.rz) continue;
          const r2 = ((x - rock.x) / rock.rx) ** 2 + ((z - rock.z) / rock.rz) ** 2;
          if (r2 < 1) bed = Math.max(bed, rock.base + rock.height * .9 * (1 - r2 ** 2));
        }
        this.bed[n] = bed;
        this.state.h[n] = Math.max(0, -bed);
      }
    }
    this.filled = end;
    const ticks = Math.min(budget - setup, Math.round((time - this.time) / step));
    this.advanceTo(this.time + ticks * step);
    return setup + ticks;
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
    const count = across ? width : span;
    const lines = across ? span : width;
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
        const eta = this.incident((this.first + line) * dz);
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
        this.sea[line] += dt * dz * mass;
      }
      for (let i = 0; i < count; i++, n += stride) {
        // A completely dry stencil has no pressure or transport.
        if (!h && !mass && (i === count - 1 || !state.h[n + stride])) {
          next.h[n] = un[n] = vn[n] = next.breaking[n] = next.foam[n] = 0;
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
        // Positive toward increasing z. A face has a single discharge
        // shared by both cells. The end walls have zero net discharge.
        if (!across) this.lateral[i + 1] += dt * dx * flux;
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
        // Transport the surface bubbles with incoming water, including
        // the first flux into a dry cell. Outflow carries the local mixture.
        const previous = i ? n - stride : n;
        const incoming = Math.max(0, mass), returning = Math.max(0, -flux);
        const retained = Math.max(0, h - ratio * (Math.max(0, flux) + Math.max(0, -mass)));
        const carried = retained * state.foam[n] + ratio *
          (incoming * state.foam[previous] + returning * state.foam[k]);
        // Rock steps are steeper than any sand face. Only a current
        // directed into the exposed step entrains air.
        const stepUp = speed > 0 ? rise : bed[previous] - floor;
        const impact = stepUp > .035 ? Math.min(1, stepUp / Math.max(.01, h)) *
          Math.min(1, Math.max(0, (Math.abs(speed) - .06) * 2.4)) : 0;
        next.foam[n] = depth > .0001 ? Math.min(1, Math.max(impact, bore * 2.8,
          carried / depth * (1 - .19 * dt))) : 0;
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

  strand(dt) {
    // Interpolate the outermost 4 mm contact line. Once it falls back,
    // leave the froth in beach coordinates until a new run overtops it.
    const { h, foam } = this.state;
    for (let row = 0; row < span; row++) {
      const start = row * width;
      let n = start + width - 2;
      while (n > start && h[n] < .004) n--;
      this.residue[row] *= 1 - .32 * dt;
      if (n === start || h[n + 1] >= .004) continue;
      const edge = x0 + dx * (n - start + (h[n] - .004) / (h[n] - h[n + 1]));
      if (edge >= this.reach[row] || this.residue[row] < .015) {
        this.reach[row] = edge;
        this.residue[row] = Math.min(1, foam[n] * 6);
      }
    }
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
      this.strand(dt);
      seconds -= dt;
      this.time += dt;
    }
  }

  advanceTo(time) {
    const ticks = Math.round((time - this.time) / step);
    for (let i = 0; i < ticks; i++) this.advance(step);
  }
}

export class Swash {
  constructor(weather, along = 0, time = 0) {
    this.modes = incomingModes(weather);
    this.startTime = this.time = time;
    this.bands = new Map();
    this.visible = [];
    this.bed = new Float64Array(size);
    this.state = fields(size);
    // Signed cubic metres through each offshore and alongshore face
    // since the window last moved, before taking any differences.
    this.sea = new Float64Array(rows);
    this.lateral = new Float64Array(rows + 1);
    this.upload = new Float32Array(size * 12);
    this.frame = this.upload.subarray(0, size * 4);
    this.surface = this.upload.subarray(size * 4, size * 8);
    this.froth = this.upload.subarray(size * 8);
    this.follow(along);
  }

  static playback(weather, along, seconds = 0) {
    return new Swash(weather, along, Math.min(-7, seconds - 5));
  }

  // Return the accepted eye position, preserving subcell movement. During
  // a jump, keep rendering the old window while its replacement catches up.
  follow(along, frameSeconds) {
    const centre = Math.round(along / dz);
    const first = centre - rows / 2;
    const left = Math.floor(centre / spacing) * spacing;
    const offset = centre - left;
    const t = Math.max(0, Math.min(1, (offset - (spacing - transition) / 2) / transition));
    const mix = t * t * (3 - 2 * t);
    const wanted = [[left, 1 - mix]];
    if (offset) wanted.push([left + spacing, mix]);
    else if (frameSeconds !== undefined) wanted.push([left - spacing, 0], [left + spacing, 0]);
    // A jump may need the right domain before the left one.
    wanted.sort((a, b) => b[1] - a[1]);

    // Prepare the neighbour ahead of the transition. Direct offline
    // seeks can skip the entire preparation zone and wait for the solve.
    let budget = frameSeconds === undefined ? Infinity :
      Math.max(1, Math.ceil(frameSeconds * 3.5 / step));
    const visible = [];
    let ready = true;
    for (const [key, weight] of wanted) {
      if (!weight && frameSeconds === undefined) continue;
      let band = this.bands.get(key);
      if (!band) {
        band = new Stretch(this.modes, key - span / 2, this.startTime);
        this.bands.set(key, band);
      }
      budget -= band.prepare(this.time, budget);
      if (weight) {
        if (band.filled < span || this.time - band.time >= step / 2) ready = false;
        visible.push({ band, weight, start: first - band.first });
      }
    }
    if (ready) {
      this.along = along;
      if (first !== this.first) {
        this.first = first;
        this.z0 = first * dz;
        this.visible = visible;
        for (const { band } of visible) {
          band.sea.fill(0);
          band.lateral.fill(0);
        }
        this.compose();
      }
    }
    for (const [key, band] of this.bands) {
      if (!wanted.some(([k]) => k === key) && !this.visible.some(v => v.band === band)) {
        this.bands.delete(key);
      }
    }
    return this.along;
  }

  // Live frames and bookmarks cross exactly the same solver ticks.
  advanceTo(seconds) {
    const tick = Math.round((seconds - this.startTime) / step);
    const current = Math.round((this.time - this.startTime) / step);
    if (tick <= current) return;
    this.time = this.startTime + tick * step;
    for (const { band } of this.visible) band.advanceTo(this.time);
    this.compose();
  }

  advance(seconds) {
    for (const { band } of this.visible) band.advance(seconds);
    this.time += seconds;
    this.compose();
  }

  // Use one weight per complete solution, identical on both sides of
  // every face. Only the offshore and two outer alongshore faces remain
  // in the volume balance. A row change starts a new control volume.
  compose() {
    const { h, u, v, breaking } = this.state;
    this.sea.fill(0);
    this.lateral.fill(0);
    for (const { band, weight, start } of this.visible) {
      for (let j = 0; j < rows; j++) this.sea[j] += weight * band.sea[start + j];
      for (let j = 0; j <= rows; j++) this.lateral[j] += weight * band.lateral[start + j];
    }
    this.exchange = this.lateral[0] - this.lateral[rows];
    for (const flow of this.sea) this.exchange += flow;
    const a = this.visible[0];
    const base = a.start * width;
    this.bed.set(a.band.bed.subarray(base, base + size));
    const left = a.band.state;
    if (this.visible.length === 1) {
      for (const key of Object.keys(left)) {
        this.state[key].set(left[key].subarray(base, base + size));
      }
      return;
    }
    const b = this.visible[1];
    const right = b.band.state;
    for (let k = 0, i = base, j = b.start * width; k < size; k++, i++, j++) {
      const ha = a.weight * left.h[i], hb = b.weight * right.h[j];
      h[k] = ha + hb;
      u[k] = h[k] ? (ha * left.u[i] + hb * right.u[j]) / h[k] : 0;
      v[k] = h[k] ? (ha * left.v[i] + hb * right.v[j]) / h[k] : 0;
      this.state.foam[k] = a.weight * left.foam[i] + b.weight * right.foam[j];
      breaking[k] = a.weight * left.breaking[i] + b.weight * right.breaking[j];
    }
  }

  // The same stable interleaved view goes to WebGPU and synchronous audio
  // readers. Its contents are valid until the next call.
  snapshot() {
    const { h, u, v, breaking } = this.state;
    const elevation = i => this.bed[i] + h[i];
    // Premultiply the reach so an empty neighbouring row doesn't
    // drag a fading strand back to the origin during interpolation.
    let reach, residue;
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
      if (i % width === 0) {
        reach = residue = 0;
        for (const { band, weight, start } of this.visible) {
          const row = start + i / width;
          const amount = weight * band.residue[row];
          reach += amount * band.reach[row];
          residue += amount;
        }
      }
      this.froth[4 * i] = this.state.foam[i];
      this.froth[4 * i + 1] = reach;
      this.froth[4 * i + 2] = residue;
    }
    return this.frame;
  }
}
