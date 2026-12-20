import { debrisShader } from "./debris.js";
import { rockShader } from "./rocks.js";
import { sprayShader } from "./spray.js";
import { terrainShader } from "./terrain.js";

export const sceneShader = /* wgsl */ `
struct View {
  frame: vec4f,  // width, height, seconds, seed
  pose: vec4f,   // yaw, pitch, eye height, distance along the strand
  lens: vec4f,   // eye x, vertical span at unit distance, first swash cell xz
  sea: vec4f,    // wind speed, heading, study (-1 for crouched shore), quality tier
  weather: vec4f, // dusk, cloud cover, wind displacement in metres (x, z)
}

// Only the per-frame fields travel in the uniform buffer.
struct ViewUniforms {
  frame: vec4f,
  pose: vec4f,
  swash: vec4f, // crouch flag, padding, first cell xz
  sea: vec4f,
}
@group(0) @binding(0) var<uniform> uniforms: ViewUniforms;
var<private> view: View;

@group(0) @binding(2) var swash: texture_2d<f32>;
@group(0) @binding(3) var swashSampler: sampler;
@group(0) @binding(4) var swashBed: texture_2d<f32>;
@group(0) @binding(5) var<uniform> weather: vec4f;
@group(1) @binding(0) var swashHistory: texture_2d<f32>;
struct History {
  displacement: vec2f,
  reach: vec4f,
  strength: vec4f,
  weights: vec4f,
}
var<private> history: History;

@vertex
fn vertexMain(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32(index & 1u), f32(index >> 1u));
  return vec4f(corner * 4.0 - 1.0, 0.0, 1.0);
}

const cloudHeight = 68.0;
// The lens and cross-shore position stay fixed for each camera study.
override eyeX: f32 = 0.0;
override lensScale: f32 = 0.96;
const defaultSun = vec3f(-0.257, 0.080, 0.963);
var<private> sun = defaultSun;
const gold = vec3f(1.0, 0.68, 0.32);

fn hash(cell: vec2i) -> f32 {
  var n = bitcast<u32>(cell.x) * 1597334677u + bitcast<u32>(cell.y) * 3812015801u;
  n = (n ^ bitcast<u32>(uniforms.frame.w)) * 2246822519u;
  n = (n ^ (n >> 16u)) * 3266489917u;
  return f32(n ^ (n >> 13u)) * (1.0 / 4294967296.0);
}

// Fade unresolved octaves to their mean before they can flicker in motion.
fn noise(p: vec2f, footprint: f32) -> f32 {
  if (footprint >= 1.0) { return 0.0; }
  let cell = vec2i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(hash(cell), hash(cell + vec2i(1, 0)), u.x);
  let b = mix(hash(cell + vec2i(0, 1)), hash(cell + vec2i(1, 1)), u.x);
  return (mix(a, b, u.y) - 0.5) * (1.0 - smoothstep(0.32, 1.0, footprint));
}

fn detail(p: vec2f, footprint: f32) -> f32 {
  let turn = mat2x2f(1.62, 1.23, -1.23, 1.62);
  let q = turn * p;
  return noise(p, footprint) + 0.52 * noise(q, footprint * 2.03)
       + 0.27 * noise(turn * q, footprint * 4.12)
       + 0.14 * noise(turn * turn * q, footprint * 8.37);
}

fn eye() -> vec3f {
  return vec3f(view.lens.x, view.pose.zw);
}

fn lightDirection() -> vec3f {
  var sun = vec3f(-0.257, 0.080, 0.963);
  switch i32(view.sea.z) {
    case 1: { sun = vec3f(-1.0, 0.086, -0.25); }
    case 2: { sun = vec3f(-1.0, 0.147, 0.007); }
    case 3: { sun = vec3f(-1.0, 0.60, -0.25); }
    case 4: { sun = vec3f(-0.94, 0.39, 0.32); }
    case 5: { sun = vec3f(-1.0, 0.032, 0.007); }
    default: {}
  }
  sun.y = mix(sun.y, -0.045, view.weather.x);
  return normalize(sun);
}

fn dusk(color: vec3f, ambient: vec3f) -> vec3f {
  let luma = dot(color, vec3f(0.21, 0.72, 0.07));
  return mix(color, ambient + 0.21 * color + vec3f(0.22 * luma), view.weather.x);
}

fn offshoreStudy() -> bool {
  return view.sea.z == 1.0 || view.sea.z == 2.0;
}

fn cloudPoint(p: vec2f) -> vec2f {
  // The offshore cameras look through a break in the marine layer toward the sun.
  let offset = select(vec2f(9.745, -16.902), vec2f(-18.0, 10.0), offshoreStudy());
  return (p - view.weather.zw) / 136.0 + offset;
}

fn density(q: vec2f, width: f32) -> f32 {
  return detail(q, width) + 0.24 * detail(q * 8.7, width * 8.7);
}

// Trace back from each receiver to the same marine layer seen by the camera.
fn sunlight(p: vec2f, height: f32, width: f32) -> f32 {
  if (view.weather.y == 2.0) { return 0.0; }
  let sun = lightDirection();
  var direct = smoothstep(-0.008, 0.026, sun.y);
  if (view.weather.y == 1.0) {
    let q = cloudPoint(p + sun.xz * ((cloudHeight - height) / max(sun.y, 0.025)));
    let cloud = density(q, max(width / 136.0, 0.012));
    direct *= 1.0 - smoothstep(-0.025, 0.30, cloud);
  }
  return direct;
}

// Look through the cloud deck from either side. The sunward density gradient
// catches small bright edges on a cooler, self-shadowed base.
fn cloudLayer(ray: vec3f, pixel: f32, background: vec3f) -> vec3f {
  return cloudLayerAt(eye(), ray, pixel, background, false);
}

fn cloudLayerAt(origin: vec3f, ray: vec3f, pixel: f32, background: vec3f, film: bool) -> vec3f {
  let rise = cloudHeight - origin.y;
  if (view.weather.y == 0.0 || rise * ray.y <= 0.0) { return background; }
  let h = max(abs(ray.y), 0.015);
  let reach = abs(rise) / h;
  let q = cloudPoint(origin.xz + ray.xz * reach);
  let span = pixel * reach / (136.0 * sqrt(h));
  let sun = lightDirection();
  let angle = length(ray - sun);
  let base = density(q, span);
  let billows = detail(q * 49.0 + base, span * 49.0);
  let mass = base + billows * 0.15;
  let ahead = density(q + sun.xz * 0.043, span);
  let relief = clamp(3.7 * (mass - ahead) + billows * 0.21, -1.0, 1.0);
  let fade = smoothstep(0.015, 0.11, h);
  if (view.weather.y == 2.0) {
    let breakLight = exp(-4.5 * angle * angle);
    let grey = vec3f(0.29, 0.36, 0.42) + 0.38 * breakLight
             + (0.08 * relief - 0.28 * mass) * (0.5 + breakLight);
    let ceiling = mix(vec3f(0.43, 0.46, 0.48), grey, fade);
    return dusk(ceiling, vec3f(0.025, 0.046, 0.08));
  }

  let glow = exp(-2.7 * angle);
  let thick = smoothstep(0.06, 0.42, mass);
  let rim = 1.0 - smoothstep(-0.06, 0.25, ahead);
  let shade = vec3f(0.255, 0.29, 0.37) + 0.14 * relief + vec3f(0.39, 0.18, 0.05) * glow;
  let bright = vec3f(1.0, 0.72, 0.48) * (0.36 + 1.15 * glow);
  var cloud = shade + bright * (0.25 * (1.0 - thick) + 0.62 * rim);
  if (film) {
    let front = smoothstep(0.48, 0.93, -dot(ray, sun)) * smoothstep(0.0, 0.06, sun.y);
    let sunlit = vec3f(1.0, 0.95, 0.8) + 0.16 * relief - 0.08 * thick;
    cloud = mix(cloud, sunlit, front);
  }
  let alpha = smoothstep(0.025, 0.16, mass) * fade;
  if (rise < 0.0) {
    // Continue through the deck under broken edges to catch the shaded sides.
    var through = background;
    if (alpha < 1.0) {
      for (var step = 3.0; step >= 1.0; step -= 1.0) {
        let side = q + ray.xz * (step * 5.0 / (136.0 * h));
        let cover = density(side, span) + 0.08 * detail(side * 37.0, span * 37.0);
        let wall = vec3f(0.56, 0.55, 0.55) + 0.08 * relief - 0.055 * step;
        through = mix(through, dusk(wall, vec3f(0.018, 0.026, 0.06)), smoothstep(0.06, 0.21, cover));
      }
    }
    cloud = vec3f(0.675, 0.663, 0.648) + 0.18 * relief + 0.1 * rim;
    cloud = mix(shade, cloud, smoothstep(0.01, 0.18, mass));
    let deck = mix(through, dusk(cloud, vec3f(0.018, 0.026, 0.06)), alpha);
    let glare = exp(-2.3 * length(normalize(ray.xz) - normalize(sun.xz)));
    let haze = vec3f(0.58, 0.6, 0.65) + vec3f(0.52, 0.35, 0.07) * glare;
    return mix(deck, dusk(haze, vec3f(0.015, 0.024, 0.047)), smoothstep(600.0, 1560.0, reach));
  }
  return mix(background, dusk(cloud, vec3f(0.018, 0.026, 0.06)), alpha);
}

// Colours here are in display space for the unorm canvas.
fn atmosphere(ray: vec3f) -> vec3f {
  let sun = lightDirection();
  let angle = length(ray - sun);
  let height = max(ray.y, 0.0);
  let glow = exp(-2.9 * angle);
  let horizon = vec3f(0.33, 0.35, 0.37) + vec3f(0.52, 0.22, 0.11) * glow;
  let haze = mix(vec3f(0.65, 0.66, 0.64), vec3f(1.04, 0.72, 0.52), glow);
  let high = mix(vec3f(0.46, 0.60, 0.65), vec3f(0.29, 0.49, 0.61), height);
  let mid = vec3f(0.70, 0.72, 0.72) + vec3f(0.17, 0.083, 0.02) * glow;
  var sky = mix(horizon, haze, 1.0 - exp(-29.0 * height));
  sky = mix(sky, mid, smoothstep(0.04, 0.24, height));
  sky = mix(sky, high, smoothstep(0.065, 0.292 + 0.15 * glow, height));
  sky += vec3f(0.21, 0.285, 0.064) * exp(-8.0 * angle);
  return sky;
}

fn skyLight(ray: vec3f, pixel: f32) -> vec3f {
  let angle = length(ray - sun);
  let h = max(ray.y, 0.0);
  var sky = atmosphere(ray);
  let cloudUV = (ray.xz / (h + 0.07) - view.weather.zw / 840.0) * vec2f(1.6, 0.62);
  let cirrus = detail(cloudUV, pixel / ((h + 0.07) * (h + 0.07)));
  sky += vec3f(0.09, 0.07, 0.05) * smoothstep(0.03, 0.6, cirrus)
       * smoothstep(0.0, 0.13, h) * exp(-3.2 * h);
  let sunset = smoothstep(0.03, 0.15, angle) * exp(-2.4 * angle);
  sky += sunset * vec3f(0.21, -0.07, -0.14) * (1.0 + cirrus * 0.67);
  sky += vec3f(0.145, 0.108, 0.115) * exp(-13.0 * angle);
  let radius = select(0.008, 0.014, view.sea.z == 5.0);
  let disc = 1.0 - smoothstep(radius - pixel, radius + pixel, angle);
  return mix(sky, vec3f(1.0, 1.0, 0.96), disc);
}

// Overlapping profiles of the coast through the marine layer.
fn headlands(ray: vec3f, pixel: f32, background: vec3f) -> vec3f {
  if (ray.y < -0.11 || ray.y > 0.30) { return background; }
  let dir = normalize(ray.xz);
  let bearing = atan2(dir.y, dir.x);
  var color = background;
  for (var i = 0; i < 3; i++) {
    let k = f32(i);
    let slope = smoothstep(-0.21 + 0.118 * k, 0.47 + 0.17 * k, dir.x);
    let loc = dir * 6.0 + vec2f(k * 19.2);
    let relief = detail(loc, pixel * 6.0);
    let ridges = detail(loc * 8.3, pixel * 50.0);
    let base = -0.002 - slope * (0.006 + k * k * 0.019) * (0.67 + relief * 0.57 + ridges * 0.24);
    let top = slope * (0.095 - 0.016 * k + 0.086 * relief + 0.012 * ridges);
    let mask = smoothstep(base - pixel, base + pixel * (2.0 + 2.0 * k), ray.y)
             * (1.0 - smoothstep(top - pixel, top + pixel, ray.y))
             * smoothstep(0.0, pixel * 2.0, slope * 0.15);
    let range = 1600.0 / (1.0 + k * k);
    let direct = sunlight(eye().xz + dir * range, ray.y * range, pixel * range);
    let light = exp(-2.8 * length(ray - sun)) * direct;
    // Use the angular face of the slope so the ridges do not stretch along a tangent.
    let face = vec2f(bearing + 5.2 * k, ray.y);
    let gully = face + vec2f(ray.y * 0.38 + ridges * 0.007, relief * 0.025);
    let folds = detail(gully * vec2f(47.0, 31.0), pixel * 56.0);
    let brush = detail(face * 172.0, pixel * 172.0);
    let sunlit = smoothstep(0.02, 0.53, folds + 0.35 * brush);
    var rock = vec3f(0.33, 0.305, 0.314) - vec3f(0.084, 0.077, 0.082) * k;
    rock += (sunlit * direct * 0.095 + brush * 0.148 + folds * 0.057) * vec3f(1.0, 0.76, 0.52);
    let haze = vec3f(0.64, 0.53, 0.50) + vec3f(0.48, 0.24, 0.09) * light;
    rock = mix(rock, haze, (0.48 - k * 0.19) * (1.0 - smoothstep(0.0, 0.25, ray.y)));
    let shade = rock.g * vec3f(0.66, 0.75, 0.8);
    color = mix(color, dusk(mix(shade, rock, direct), vec3f(0.01, 0.018, 0.033)), mask);
  }
  return color;
}

${terrainShader}
${rockShader}
${debrisShader}
${sprayShader}

fn offshoreSky(ray: vec3f, pixel: f32) -> vec3f {
  let sunset = view.sea.z == 2.0;
  let light = sun;
  let angle = length(ray - light);
  let h = max(ray.y, 0.0);
  let glow = exp(-4.3 * angle);
  let horizon = select(vec3f(0.78, 0.72, 0.61), vec3f(0.84, 0.41, 0.16), sunset);
  let zenith = select(vec3f(0.17, 0.59, 0.94), vec3f(0.28, 0.16, 0.13), sunset);
  var sky = mix(horizon, zenith, smoothstep(0.0, 0.34, h));
  sky += glow * vec3f(0.70, 0.40, 0.08);

  sky += vec3f(1.0, 0.69, 0.30) * exp(-16.0 * angle) * select(0.42, 1.7, sunset);
  let radius = select(0.009, 0.022, sunset);
  return mix(sky, vec3f(1.0), 1.0 - smoothstep(radius - pixel, radius + pixel, angle));
}

// Four travelling components per band, in metres in the wind's frame.
const swellX = vec4f(0.3721, 0.5248, 0.8869, 1.2668);
const swellZ = vec4f(-0.095, -0.247, -0.0133, -0.2436);
const swellA = vec4f(0.20, 0.168, 0.113, 0.066);
const chopX = vec4f(1.62, 2.49, 3.47, 4.12);
const chopZ = vec4f(0.68, -1.01, 1.74, -3.21);
const chopA = vec4f(0.028, 0.017, 0.011, 0.008);

fn seaEnergy() -> f32 {
  return 0.08 + 1.84 * view.sea.x / (view.sea.x + 7.0);
}

struct Waves {
  kx: vec4f,
  kz: vec4f,
  phase: vec4f,
  amplitude: vec4f,
}

fn waves(kx: vec4f, kz: vec4f, phase: vec4f, amplitude: vec4f, footprint: f32) -> Waves {
  let k = sqrt(kx * kx + kz * kz);
  let weight = 1.0 - smoothstep(vec4f(0.6), vec4f(3.0), k * footprint);
  return Waves(kx, kz, phase - sqrt(9.81 * k) * view.frame.z, amplitude * weight);
}

fn slope(w: Waves, phase: vec4f) -> vec2f {
  let gradient = -sin(phase) * w.amplitude;
  return vec2f(dot(gradient, w.kx), dot(gradient, w.kz));
}

fn randomPhase(band: i32) -> vec4f {
  return 6.283185 * vec4f(hash(vec2i(0, band)), hash(vec2i(1, band)),
                         hash(vec2i(2, band)), hash(vec2i(3, band)));
}

// Tilt from short, wind-stretched groups of capillaries. At low angles
// their extent along the crest can stay resolved across many pixels even
// when the projected length down the face is smaller than a pixel.
fn capillaries(p: vec2f, width: f32) -> vec2f {
  var tilt = vec2f(0.0);
  for (var i = 0; i < 5; i++) {
    let frequency = 3.7 * pow(2.24, f32(i));
    let footprint = frequency * width;
    if (footprint >= 1.0) { break; }
    let q = p * frequency - vec2f(0.86, 0.08) * sqrt(frequency) * view.frame.z;
    let across = noise(q * vec2f(0.32, 1.0), footprint);
    let along = noise(q * vec2f(0.68, 0.88) + vec2f(35.5, across), footprint);
    tilt += vec2f(across + 0.35 * along, along - 0.23 * across);
  }
  return tilt;
}

fn seaSurface(ray: vec3f, distance: f32, pixel: f32, direct: f32) -> vec3f {
  let heading = vec2f(cos(view.sea.y), sin(view.sea.y));
  let basis = mat2x2f(heading, vec2f(-heading.y, heading.x));
  let origin = eye().xz * basis;
  let dir = ray.xz * basis;
  let energy = seaEnergy();
  let stretch = 1.0 / (0.65 + 0.35 * energy);
  let grazing = max(-ray.y, 0.0001);
  let width = pixel * distance;
  let footprint = width / grazing;

  let swell = waves(swellX * stretch, swellZ * stretch,
                    randomPhase(0) + vec4f(2.563, 0.408, 1.438, 4.794),
                    energy * swellA, footprint);
  let chop = waves(chopX, chopZ, randomPhase(1), energy * chopA, footprint);

  // Trace the nearest face between the maximum crest and trough. At a grazing
  // angle bound the search length and let only the resolved normals survive.
  let ka = swell.kx * dir.x + swell.kz * dir.y;
  let kb = chop.kx * dir.x + chop.kz * dir.y;
  let a = swell.phase + swell.kx * origin.x + swell.kz * origin.y;
  let b = chop.phase + chop.kx * origin.x + chop.kz * origin.y;
  let bound = dot(swell.amplitude + chop.amplitude, vec4f(1.0));
  let extent = min(min(bound, view.pose.z * 0.75) / grazing, 8.0);
  let displacement = extent / max(bound, 0.0001);
  var near = distance - extent;
  var far = near;
  let steps = 10.0 + view.sea.w * 3.0;
  for (var i = 1.0; i <= steps; i += 1.0) {
    far = distance + extent * (2.0 * i / steps - 1.0);
    let h = dot(swell.amplitude, cos(a + ka * far)) + dot(chop.amplitude, cos(b + kb * far));
    if (far + h * displacement >= distance) { break; }
    near = far;
  }
  for (var i = 0; i < 7; i++) {
    let mid = 0.5 * (near + far);
    let h = dot(swell.amplitude, cos(a + ka * mid)) + dot(chop.amplitude, cos(b + kb * mid));
    if (mid + h * displacement >= distance) { far = mid; } else { near = mid; }
  }
  let hit = 0.5 * (near + far);
  let elevation = dot(swell.amplitude, cos(a + ka * hit));
  let face = slope(swell, a + ka * hit);
  var gradient = face + slope(chop, b + kb * hit);

  // Advect the small waves with the orbital motion of the long waves. Their
  // projected footprint contracts on a steep face and expands on its back.
  var p = origin + dir * hit + 0.62 * gradient;
  let span = width / max(grazing + dot(gradient, dir), 0.035);
  for (var i = 0; i < 6; i++) {
    let scale = pow(2.11, f32(i));
    if (scale * span > 0.55) { break; }
    let band = waves(vec4f(5.08, 7.14, 7.56, 9.35) * scale,
                     vec4f(-4.34, 2.58, 5.66, -5.29) * scale,
                     randomPhase(2 + i), vec4f(0.009, 0.0065, 0.0054, 0.0044) / scale, span);
    let ripple = slope(band, band.phase + p.x * band.kx + p.y * band.kz) * energy;
    gradient += ripple;
    p += ripple * (0.4 / scale);
  }

  let facets = capillaries(p, width) * energy;
  gradient += vec2f(0.245, 0.195) * facets;
  let light = sun;
  let normal = basis * gradient;
  let n = normalize(vec3f(-normal.x, 1.0, -normal.y));
  let reflected = reflect(ray, n);
  let glancing = clamp(1.0 + dot(ray, n), 0.0, 1.0);
  let facing = dot(face, dir);
  // Average the reflected sky over many unresolved facets at grazing angles.
  let resolved = 1.0 - smoothstep(0.45, 3.0, footprint);
  let thickness = smoothstep(0.08, 0.46, elevation) * resolved;
  // Backlighting follows the elevated face, even when the tiny facets on it tip away.
  let through = thickness * smoothstep(-0.12, 0.13, facing + 0.28 * length(face))
              * smoothstep(0.0, 0.92, dot(ray.xz, light.xz));
  let tilt = dot(gradient, dir);
  let bright = 1.0 - smoothstep(0.015, 0.17, 0.45 * facing + 0.55 * tilt);
  let sunset = view.sea.z == 2.0;
  let deep = mix(vec3f(0.017, 0.236, 0.426), vec3f(0.113, 0.333, 0.291), through);
  let sky = mix(vec3f(0.38, 0.61, 0.82), vec3f(0.17, 0.39, 0.71),
                smoothstep(0.0, 0.5, reflected.y) * resolved);
  let fresnel = mix(0.58, bright * (0.39 + 0.55 * pow(glancing, 4.0))
                         * (1.0 - 0.94 * thickness), resolved);
  var color = mix(deep, sky, fresnel);
  if (sunset) {
    color = mix(vec3f(0.137, 0.109, 0.104), vec3f(0.31, 0.29, 0.30), fresnel);
  }

  let azimuth = length(normalize(ray.xz + vec2f(0.000001)) - normalize(light.xz));
  let haze = 1.0 - exp(-distance * 0.003 - smoothstep(27.0, 135.0, distance));
  let horizon = select(vec3f(0.35, 0.50, 0.62), vec3f(0.21, 0.17, 0.16), sunset);
  color = mix(color, horizon, haze);

  // The sky around the sun is a broad source. The disc itself is reflected
  // only by facets whose normals approach the half vector.
  let halfVector = normalize(light - ray);
  let mismatch = length(n.xz - halfVector.xz);
  let roughness = 0.035 + 0.16 * energy;
  let spread = (grazing + max(0.01, light.y)) * roughness;
  let road = exp(-pow(azimuth / (2.0 * spread), 2.0));
  let sharp = exp(-pow(mismatch / (0.052 + 0.023 * energy), 2.0));
  let unresolved = max(smoothstep(0.028, 0.115, width), 1.0 - resolved);
  let spark = mix(sharp, 0.085 * road, unresolved);
  let overcast = view.weather.y == 2.0;
  let diffuse = vec3f(0.105, 0.175, 0.185) + vec3f(0.30, 0.265, 0.28) * fresnel;
  let wrinkling = detail((eye().xz + ray.xz * distance) * vec2f(0.85, 0.24)
                        - view.weather.zw * 0.08, width) * 0.08;
  if (overcast) { return dusk(diffuse + wrinkling, vec3f(0.01, 0.025, 0.055)); }
  if (eye().y > cloudHeight) {
    // From above, resolve groups of wind-driven facets and broaden their reflection.
    let groups = origin + dir * distance - (view.weather.zw * basis) * 0.3;
    let ripple = detail(groups * vec2f(0.04, 0.01), footprint * 0.04);
    let shine = exp(-1.3 * pow(azimuth * stretch, 2.0) - 0.5 * pow(abs(grazing - light.y), 2.0));
    let reflection = mix(vec3f(0.43, 0.47, 0.55), vec3f(0.988, 0.896, 0.719), shine);
    color = mix(vec3f(0.30, 0.36, 0.45), reflection, direct) + ripple * energy * 0.08;
    return dusk(color, vec3f(0.01, 0.02, 0.04));
  }
  if (view.sea.z == 1.0) {
    let visibleSky = 1.0 - 0.84 * smoothstep(0.05, 0.16, facing) * (1.0 - thickness) * resolved;
    let warmth = exp(-pow(azimuth / 0.70, 2.0)) * fresnel * (1.0 - haze) * visibleSky;
    color = mix(color, vec3f(1.01, 0.80, 0.49), min(0.85, 1.48 * warmth));
    color += vec3f(1.0, 0.72, 0.35) * spark * 0.48;
  } else if (view.sea.z == 5.0) {
    color = mix(vec3f(0.149, 0.187, 0.195), vec3f(0.424, 0.431, 0.408), fresnel) + wrinkling;
    color += vec3f(1.0, 0.49, 0.23) * (0.175 * road + 0.84 * spark);
  } else {
    color += vec3f(0.40, 0.176, 0.018) * road * (0.44 + 0.82 * fresnel);
    color += vec3f(1.0, 0.74, 0.35) * spark * 1.86;
  }
  var water = mix(diffuse * 0.73, color, direct);
  if (view.weather.y == 1.0 && offshoreStudy()) {
    // Offshore water already fades into its own horizon above.
    water = mix(water, color, haze);
  } else if (view.weather.y == 1.0) {
    // Haze scatters light into distant shadows and softens the sunlit water beyond.
    let mist = 1.0 - exp(-distance * 0.018);
    let horizonLight = atmosphere(vec3f(ray.x, 0.0, ray.z)) * 0.54;
    water = mix(water, horizonLight, 0.85 * mist) + wrinkling * mist;
  }
  return dusk(water, vec3f(0.012, 0.025, 0.047));
}

// The same travelling ripples tilt the view through the surface and
// bend the projected ridges of light on the bottom.
fn shallowRipples(p: vec2f, footprint: f32) -> vec2f {
  let q = p * vec2f(11.0, 15.0) - vec2f(1.7, 0.63) * view.frame.z;
  let r = mat2x2f(1.8, 1.37, -1.37, 1.8) * q + vec2f(0.4, 2.1) * view.frame.z;
  return vec2f(noise(q, 15.0 * footprint), noise(q + 41.3, 15.0 * footprint))
       + 0.34 * vec2f(noise(r, 34.0 * footprint), noise(r - 18.2, 34.0 * footprint));
}

fn shallowNormal(p: vec2f, footprint: f32) -> vec3f {
  let swell = p * vec2f(2.7, 5.8) - view.frame.z * vec2f(0.91, 0.74);
  let tilt = 0.18 * vec2f(detail(swell, 5.8 * footprint), detail(swell + 17.0, 5.8 * footprint))
           + 0.13 * shallowRipples(p, footprint);
  return normalize(vec3f(-tilt.x, 1.0, -tilt.y));
}

// Return bed coordinates and the length of the submerged ray.
fn bedRay(p: vec2f, ray: vec3f, normal: vec3f, depth: f32) -> vec3f {
  let direction = refract(ray, normal, 1.0 / 1.333);
  let path = depth / max(0.00001, bedHeight(direction.xz) - direction.y);
  return vec3f(p + direction.xz * path, path);
}

fn throughWater(bed: vec3f, path: f32) -> vec3f {
  let green = vec3f(0.093, 0.34, 0.271);
  let blue = vec3f(0.035, 0.205, 0.342);
  let scattered = mix(green, blue, smoothstep(0.33, 1.02, path));
  // Keep the first handspan clear, then build up the green scattering
  // as the ray crosses more suspended sand in the surf.
  let transmission = exp(-3.1 * path * smoothstep(0.14, 0.56, path));
  return mix(scattered, bed, transmission);
}

fn waterReflection(ray: vec3f, normal: vec3f, pixel: f32) -> vec4f {
  let reflected = reflect(ray, normal);
  let glancing = clamp(1.0 + dot(ray, normal), 0.0, 1.0);
  let fresnel = 0.0204 + 0.9796 * pow(glancing, 5.0);
  let disc = exp(-1500.0 * dot(reflected - sun, reflected - sun));
  return vec4f(skyLight(reflected, pixel) + vec3f(2.0, 1.6, 0.95) * disc, fresnel);
}

// Approximate the folds of focused sunlight by the gaps between the two
// nearest moving wave centres. A sharp core sits inside a broader halo.
fn cellWalls(uv: vec2f, width: f32, time: f32) -> f32 {
  if (width >= 0.25) { return 0.0; }
  let cell = vec2i(floor(uv));
  let local = fract(uv) - 0.5;
  var nearest = vec2f(4.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let offset = vec2i(x, y);
      let id = cell + offset;
      let phase = 6.283185 * vec2f(hash(id), hash(id + vec2i(41, 9)));
      let centre = vec2f(offset) + 0.36 * sin(phase + vec2f(1.43, 1.77) * time);
      let d = dot(centre - local, centre - local);
      nearest = vec2f(min(nearest.x, d), min(nearest.y, max(nearest.x, d)));
    }
  }
  let distances = sqrt(nearest);
  let gap = distances.y - distances.x;
  let radius = sqrt(0.003 + width * width);
  let core = exp(-gap * gap / (radius * radius)) * 0.055 / radius;
  return (0.71 * core + 0.29 * exp(-5.0 * gap)) * (1.0 - smoothstep(0.04, 0.25, width));
}

fn caustics(bed: vec2f, footprint: f32, light: f32) -> f32 {
  let frequency = vec2f(9.1, 12.4);
  // Include the ripple drift over a short exposure in the filter width.
  let width = frequency.y * length(vec2f(footprint, 0.0015));
  if (light <= 0.55 || width >= 0.25) { return 0.0; }
  let depth = sheetAt(bed).flow.x;
  let direct = smoothstep(0.55, 1.0, light) * smoothstep(0.0, 0.055, depth);
  let source = bed + sun.xz * (1.13 * depth);
  let bend = shallowRipples(source, footprint);
  let uv = source * frequency + 0.79 * bend - vec2f(0.68, 0.16) * view.frame.z;
  let broad = cellWalls(uv, width, view.frame.z);
  let fine = cellWalls(uv * 3.6 + 1.4 * bend + 0.9 * view.frame.z, 3.6 * width, view.frame.z);
  let strength = detail(source * 9.4 - view.frame.z * 0.47, 9.4 * footprint);
  let shoal = 1.0 - smoothstep(0.11, 0.18, depth + 0.028 * strength);
  let focus = smoothstep(-0.27, 0.17, strength + bend.x * 0.44);
  return direct * (broad * (0.66 + 0.60 * focus) * (1.0 - 0.28 * shoal)
                 + fine * shoal * (0.76 - 0.57 * focus));
}

fn submergedSand(hit: vec3f, footprint: f32, direct: f32) -> vec3f {
  let p = hit.xy;
  let light = rockLight(vec3f(p.x, bedHeight(p), p.y), footprint, direct);
  let pigment = sand(p, footprint, 0.0);
  let ridges = sin(p.x * 69.0 + 5.0 * detail(p * 5.2, footprint * 5.2) + p.y * 24.0);
  let relief = ridges * (1.0 - smoothstep(0.004, 0.026, footprint));
  let base = pigment * 0.69 + vec3f(0.291, 0.231, 0.111) + 0.044 * relief;
  let focused = vec3f(0.65, 0.62, 0.49) * caustics(p, footprint, light * direct);
  let sandColor = mix(pigment, base, smoothstep(0.0, 0.064, hit.z));
  let lit = mix(sandColor.g * vec3f(0.76, 0.83, 0.92), sandColor, direct) * light + focused;
  return throughWater(lit, hit.z);
}

const cellSize = 0.2;

struct Sheet {
  flow: vec4f, // depth, velocity xz, breaking
  elevation: f32,
  bedUV: vec2f,
  local: f32,
}

fn sampleSheet(p: vec2f, origin: vec2f) -> Sheet {
  let size = vec2f(textureDimensions(swash));
  let cell = (p - origin) / cellSize;
  let centre = clamp(cell, vec2f(0), size - 1.0) + 0.5;
  let uv = centre / size;
  let margin = min(cell, size - 1.0 - cell);
  let local = smoothstep(0.0, 10.0, min(margin.x, margin.y));
  let bed = bedHeight(p);
  let still = vec4f(max(0.0, -bed), 0, 0, 0);
  let flow = mix(still, textureSampleLevel(swash, swashSampler, uv, 0), local);
  let bedUV = centre / vec2f(textureDimensions(swashBed));
  let base = mix(bed, textureSampleLevel(swashBed, swashSampler, bedUV, 0).r, local);
  return Sheet(flow, base + flow.x, bedUV, local);
}

fn sheetAt(p: vec2f) -> Sheet {
  return sampleSheet(p, view.lens.zw);
}

// The nearest crest can hide both a trough and a rock. Trace the local
// patch even for rays whose still-water intersection lies beyond it.
fn traceSheet(eye: vec3f, ray: vec3f, limit: f32) -> f32 {
  if (eye.y > 1.3 && ray.y >= 0.0) { return -1.0; }
  var near = max(0.0, (eye.y - 1.3) / max(0.00001, -ray.y));
  let end = min(limit, 22.0);
  if (near >= end) { return -1.0; }
  let stepSize = max(0.2, (end - near) / (40.0 + 16.0 * view.sea.w));
  for (var i = 0; i < 80; i++) {
    var far = min(near + stepSize, end);
    let point = eye + ray * far;
    let sheet = sheetAt(point.xz);
    if (sheet.flow.x > 0.001 && point.y <= sheet.elevation) {
      for (var j = 0; j < 8; j++) {
        let mid = (near + far) * 0.5;
        let q = eye + ray * mid;
        let sample = sheetAt(q.xz);
        if (q.y <= sample.elevation && sample.flow.x > 0.001) {
          far = mid;
        } else {
          near = mid;
        }
      }
      return far;
    }
    if (far >= end) { return -1.0; }
    near = far;
  }
  return -1.0;
}

// Reset each short stretch of advection while its weight is zero. Long
// backtraces with a single local velocity would pull the lace into stripes.
fn frothAt(p: vec2f, flow: vec2f, footprint: f32) -> f32 {
  let phase = fract(view.frame.z * 1.6);
  let q = p - flow * ((phase - 0.5) / 1.6);
  let r = p - flow * ((fract(phase + 0.5) - 0.5) / 1.6);
  return mix(detail(q * 10.0, footprint * 10.0),
             detail(r * 10.0 + 31.0, footprint * 10.0),
             smoothstep(0.0, 0.5, abs(phase - 0.5)));
}

// Blend the material before the traced geometry flattens to still water.
// Keep the continuation out of the solver and the ray search.
fn coastBlend(z: f32) -> f32 {
  let along = z - view.lens.w;
  let extent = (f32(textureDimensions(swash).y) - 1.0) * cellSize;
  let band = min(4.6, 0.25 * extent);
  return 1.0 - smoothstep(0.4 * band, band, min(along, extent - along));
}

// RMS shore-normal amplitude relative to an onshore wind. The wavelength
// stretch cancels in the projection, just as in the solver's boundary flux.
fn incidentFraction() -> f32 {
  let c = cos(view.sea.y);
  let s = sin(view.sea.y);
  const a = swellA / sqrt(swellX * swellX + swellZ * swellZ);
  const b = chopA / sqrt(chopX * chopX + chopZ * chopZ);
  const onshore = dot(a * swellX, a * swellX) + dot(b * chopX, b * chopX);
  let swell = a * max(vec4f(0), c * swellX - s * swellZ);
  let chop = b * max(vec4f(0), c * chopX - s * chopZ);
  return sqrt((dot(swell, swell) + dot(chop, chop)) / onshore);
}

fn pixelSize() -> f32 {
  return max(lensScale / uniforms.frame.y, 0.73 / uniforms.frame.x);
}

fn strandedFoam(p: vec2f, width: f32) -> f32 {
  // Neighbouring cells can hold separate retreats. Filter their coverage,
  // since averaging reaches would draw a third line on bare sand.
  let distance = p.x - history.reach;
  let strength = select(vec4f(0), history.strength, abs(distance) <= vec4f(0.14));
  if (all(strength <= vec4f(0)) || width > 0.06) { return 0.0; }
  // Once exposed, even the smallest bubbles are pinned to the grains.
  let drift = detail(p * vec2f(3.0, 7.0), 7.0 * width);
  let froth = detail(p * 55.0, 55.0 * width);
  let pores = noise(p * 264.0, 264.0 * width);
  let cells = cellWalls((p + 0.006 * froth) * 82.0, 82.0 * width, 0.0);
  let centre = distance + 0.072 * drift + 0.016 * froth;
  let band = 1.0 - smoothstep(vec4f(0.004), vec4f(0.046 + width), abs(centre));
  let clumps = band + 0.93 * froth + 0.51 * pores + 0.56 * cells;
  let cover = smoothstep(vec4f(1.01), vec4f(1.23), clumps + strength);
  let fade = smoothstep(vec4f(0), vec4f(0.39), strength);
  let relief = clamp(0.94 + 0.12 * pores + 0.18 * cells, 0.0, 1.0);
  return dot(history.weights, cover * fade) * relief * (1.0 - smoothstep(0.02, 0.06, width));
}

// The film lies below the elevation plane in the atlas. Sample it only
// at the final hit, keeping it out of the crest search and normal stencil.
fn sandWetness(sheet: Sheet) -> f32 {
  if (textureDimensions(swashBed).y == textureDimensions(swash).y) { return 0.0; }
  let uv = sheet.bedUV + vec2f(0, 0.5);
  return sheet.local * textureSampleLevel(swashBed, swashSampler, uv, 0).r;
}

fn drainingSand(point: vec3f, ray: vec3f, footprint: f32, base: vec3f, direct: f32, gloss: f32, saturation: f32) -> vec3f {
  // Pore water darkens the grains longer than the continuous mirror survives.
  let dark = base * mix(vec3f(1), vec3f(0.53, 0.55, 0.61), saturation);
  if (gloss == 0.0) { return dark; }

  // Fine corrugations in the draining film stretch across the slope.
  let p = point.xz;
  let wash = detail(p * vec2f(5, 21), 21.0 * footprint);
  let ridges = detail(p * vec2f(55, 137) + 1.7 * wash, 137.0 * footprint);
  let cross = noise(p * 49.0, 49.0 * footprint);
  let normal = normalize(vec3f(-0.055 + 0.025 * cross, 1, 0.023 * wash + 0.046 * ridges));
  let bounce = reflect(ray, normal);
  let blur = pixelSize() + 0.0015 + 0.019 * (1.0 - gloss);
  // Unresolved facets scatter some of the pale horizon into the blue sky.
  let haze = atmosphere(vec3f(bounce.x, 0.12, bounce.z));
  let sky = cloudLayerAt(point, bounce, blur, mix(skyLight(bounce, blur), haze, 0.16), true);
  let glint = exp(-1900.0 * dot(bounce - sun, bounce - sun));
  let tone = select(vec3f(1.27, 1.04, 0.96), vec3f(1), view.weather.y == 2.0);
  let reflection = sky * tone + 2.0 * gold * direct * glint;
  let grazing = clamp(1.0 + dot(ray, normal), 0.0, 1.0);
  return mix(dark, reflection, gloss * (0.08 + 0.84 * grazing));
}

fn rockColor(stone: vec3f, direct: f32) -> vec3f {
  let shade = stone.g * vec3f(0.66, 0.75, 0.8);
  return mix(shade, stone, direct);
}

// A ray can hit the moving sheet before the sand. Keep the projection
// of the whole pixel on the slope independent of that hit.
struct BedPixel {
  point: vec3f,
  span: vec2f,
}
var<private> bedPixel: BedPixel;

fn strand(ray: vec3f, point: vec3f, span: vec2f, rock: vec4f) -> vec3f {
  let pixel = pixelSize();
  let p = point.xz;
  let footprint = max(span.x, span.y);
  let sheet = sheetAt(p);
  let projected = bedPixel.span.x > 0.0;
  let bank = select(point, bedPixel.point, projected);
  let landSpan = select(span, bedPixel.span, projected);
  let width = max(landSpan.x, landSpan.y);
  let q = bank.xz;
  let wet = sandWetness(sheetAt(q));
  // Move the shadow receiver up to the sheet as it covers the film.
  let cover = smoothstep(0.001, 0.004, sheet.flow.x);
  let receiver = mix(bank, point, cover);
  let shadowWidth = mix(width, footprint, cover);
  let direct = sunlight(receiver.xz, receiver.y, shadowWidth);
  let coast = detail(vec2f(0.42, q.y * 0.057), landSpan.y * 0.057);
  let grain = detail(q * 6.6, 6.6 * width);
  let dry = smoothstep(1.0, 3.7, q.x + 0.34 * grain - 1.04 * coast);
  // The film smooths the wind ripples without changing the underlying pigment.
  let saturation = smoothstep(0.0, 0.49, wet);
  let ripples = dry * (1.0 - saturation);
  let dunes = detail(q * vec2f(0.72, 0.27), landSpan.x * 0.72 + landSpan.y * 0.27);
  let ground = sand(q, width, ripples) + vec3f(0.165, 0.148, 0.075) * (dry - ripples)
             + vec3f(0.124, 0.10, 0.082) * dunes * dry;
  let scatter = debris(q, ray, width, ground, direct);
  let bed = scatter.color;
  let mirror = vec3f(ray.x, -ray.y, ray.z);
  let diffuse = vec3f(0.416, 0.472, 0.51);
  let reflected = mix(diffuse, atmosphere(mirror), direct);
  let glancing = pow(1.0 - abs(ray.y), 3.0);
  let grit = noise(q * 17.0, min(landSpan.x, landSpan.y) * 13.0);
  let sandGrey = vec3f(0.438, 0.385, 0.365) + (bed.g - 0.43) * 0.78 + grit * 0.18;
  let fill = select(1.0, 0.5, view.weather.y == 1.0);
  // At grazing angles the wet bank reflects the grey sky. Looking down,
  // the warmer grains show through the thin film between waves.
  let specks = noise(q * 380.0, width * 380.0);
  let grains = vec3f(0.572, 0.512, 0.467) + (bed.g - ground.g) * 0.46 + grit * 0.045 + specks * 0.16;
  // The run-up reaches the high-water mark. Fade the damp grains over
  // the last 37 cm of the bank, where the wind ripples are fully exposed.
  let damp = 1.0 - smoothstep(0.95, 1.0, dry);
  let cloudy = mix(sandGrey, grains, damp * smoothstep(0.16, 0.65, -ray.y));
  let ambient = select(sandGrey * vec3f(0.76, 0.83, 0.92) * fill, cloudy, view.weather.y == 2.0);
  let sandLight = mix(ambient, bed, direct);
  // Rock shadows cut the direct sun. The film still sees the sky.
  let light = rockLight(receiver, shadowWidth, direct);
  // Damp grains still scatter cloud light after the mirror has faded.
  let bounce = select(vec3f(0), vec3f(0.24, 0.25, 0.29), view.weather.y == 1.0);
  let skylight = (1.0 - light) * direct * smoothstep(0.0, 0.08, wet) * bounce;
  let gloss = smoothstep(0.16, 0.57, wet);
  let film = drainingSand(bank, ray, width, sandLight * light + skylight, direct * light, gloss, saturation);
  // Raised debris keeps its own finish above the film.
  let relief = scatter.coverage;
  let polish = (1.0 - dry) * (0.13 + 0.69 * glancing);
  var color = mix(film, mix(sandLight, reflected, polish) * light, relief);
  let azimuth = length(normalize(ray.xz + vec2f(0.000001)) - normalize(sun.xz));
  color += direct * light * gold * relief * polish * exp(-24.0 * azimuth - 9.0 * abs(mirror.y - sun.y));

  let incident = incidentFraction();
  let activeSurf = smoothstep(0.0, 0.1, incident);
  let continuation = activeSurf * coastBlend(p.y);
  var depth = sheet.flow.x;
  var breaker = sheet.flow.w;
  var swell = vec2f(0);
  var shore = 0.0;
  if (continuation > 0.0) {
    let t = view.frame.z;
    let along = abs(p.y - view.pose.w);
    let bend = 0.00044 * along * along / (1.0 + 0.0016 * along);
    let wind = incident * seaEnergy() / 1.92;
    let coast = detail(vec2f(0.42, p.y * 0.057), span.y * 0.057);
    let tide = sin(0.83 * t - 0.47 * p.y + coast * 2.0);
    let scallop = 0.37 * noise(vec2f(p.y * 1.52, t * 0.4), 1.52 * span.y);
    shore = wind * (3.8 + tide * 1.45) + incident * (1.8 * coast - bend + scallop) - p.x;
    depth = mix(depth, max(0.0, shore * 0.055), continuation);

    let chop = detail(p * vec2f(1.12, 2.1) - t * vec2f(0.91, 0.74), 1.4 * footprint);
    let broad = detail(p * vec2f(0.46, 0.21) - vec2f(0.41 * t, 0.0), 0.46 * footprint);
    let wave = p.x * 1.48 + broad * 1.48 + chop * 0.32 - t * 1.28 + p.y * 0.10;
    let resolved = 1.0 - smoothstep(0.4, 2.8, footprint);
    let crest = (1.0 - smoothstep(0.07, 0.67, abs(sin(wave * 0.5)))) * resolved;
    swell = incident * vec2f(0.11 * sin(wave) * resolved + 0.29 * chop, 0.22 * broad + 0.32 * chop);
    breaker = mix(breaker, wind * crest * smoothstep(0.5, 2.0, shore), continuation);
  }
  if (depth > 0.001 || (continuation > 0.0 && shore > -0.1)) {
    let velocity = sheet.flow.yz;
    let dx = vec2f(cellSize * 0.5, 0);
    let east = sheetAt(p + dx);
    let west = sheetAt(p - dx);
    let north = sheetAt(p + dx.yx);
    let south = sheetAt(p - dx.yx);
    let slope = vec2f(east.elevation - west.elevation, north.elevation - south.elevation) / cellSize;
    let gradient = vec2f(east.flow.x - west.flow.x, north.flow.x - south.flow.x) / cellSize;
    let froth = activeSurf * frothAt(p, velocity, footprint);
    let ripple = capillaries(p - velocity * 0.09, footprint);
    let speed = length(velocity);
    let motion = max(incident * continuation, smoothstep(0.0, 0.5, speed));
    let rough = 0.084 * motion + min(0.11, 0.041 * speed) + 0.15 * breaker;
    let tilt = mix(slope, swell, continuation) + rough * ripple;
    let normal = normalize(vec3f(-tilt.x, 1, -tilt.y));
    let bounce = reflect(ray, normal);
    let fresnel = pow(clamp(1.0 + dot(ray, normal), 0.0, 1.0), 4.0);
    let shallows = sandLight * vec3f(0.82, 0.92, 0.96);
    let deep = vec3f(0.105, 0.184, 0.197) + vec3f(0.05, 0.115, 0.093) * breaker;
    let under = mix(shallows, deep, smoothstep(0.04, 0.38, depth));
    var surface = mix(under, mix(diffuse, atmosphere(bounce), direct), 0.34 + 0.51 * fresnel);
    surface += direct * vec3f(1.0, 0.85, 0.59) * exp(-125.0 * length(bounce - sun));

    let rippleNormal = shallowNormal(p, sqrt(span.x * span.y));
    let facet = normalize(rippleNormal - rippleNormal.y * vec3f(tilt.x, 0, tilt.y));
    let hit = bedRay(p, ray, facet, depth);
    var bottom = sandLight * light;
    if (view.weather.y == 2.0) {
      // Saturation darkens the sand beneath the sheet before the longer
      // refracted path through deeper water starts filtering the light.
      let relief = (bed.g - ground.g) * 0.38 + specks * 0.075;
      let saturated = vec3f(0.447, 0.41, 0.36) + relief + 0.28 * dot(facet.xz, ray.xz);
      bottom = mix(bottom, saturated * light, smoothstep(0.0, 0.027, depth));
    }
    if (depth > 0.04) {
      let submerged = submergedSand(hit, footprint + pixel * hit.z, direct);
      bottom = mix(bottom, submerged, smoothstep(0.04, 0.08, depth));
    }
    // The unrefracted ray is a useful proxy only close to the surface.
    // By the refracted bed, its rock silhouette must give way to sand.
    if (rock.w >= 0.0 && hit.z > 0.0) {
      let path = clamp(rock.w - length(point - eye()), 0.0, hit.z);
      let stone = throughWater(rockColor(rock.rgb, direct) * light, path);
      bottom = mix(stone, bottom, smoothstep(0.0, hit.z, path));
    }
    let reflection = waterReflection(ray, facet, pixel);
    // At low angles a pixel spans many facets. Average the sky across
    // them, keeping broken glints on the longer, still visible waves.
    let unresolved = smoothstep(0.011, 0.052, footprint);
    let road = exp(-pow(azimuth / (0.042 + 0.37 * abs(ray.y)), 2.0));
    let flash = smoothstep(0.17, 0.44, tilt.x + ripple.y + 0.38 * swell.y);
    let haze = reflected * vec3f(0.71, 0.68, 0.81) + direct * road * (0.11 + 1.1 * flash) * gold;
    let sky = mix(mix(diffuse, reflection.rgb, direct), haze, unresolved);
    let facetFresnel = clamp(reflection.a + unresolved * (0.24 * ripple.y + 0.15 * swell.y), 0.0, 1.0);
    // Breaking water obscures the refracted bed and reflects the larger sheet.
    let clear = mix(bottom, sky * light, facetFresnel);
    surface = mix(clear, surface * light, smoothstep(0.0, 1.0, breaker));

    // Approximate distance to the advancing or receding wet/dry contour.
    let contour = (sheet.flow.x - 0.004) / max(0.045, length(gradient));
    let edge = mix(contour, shore, continuation) + 0.057 * froth;
    let blur = min(0.05, footprint);
    let water = smoothstep(-0.006 - blur, 0.006 + blur, edge);
    let runoff = smoothstep(0.27, 0.85, length(slope)) * smoothstep(0.25, 1.1, speed);

    // Bubbles pile up in a narrow lip, then open into patches behind it.
    // During backwash the tongue thins and leaves less foam on the film.
    let material = p - history.displacement;
    let pores = noise(material * 320.0, footprint * 320.0);
    let lip = edge - 0.009 * froth - 0.004 * pores;
    let rim = 1.0 - smoothstep(0.016, 0.027 + blur, lip);
    let reach = mix(0.33, 1.12, smoothstep(-0.1, 0.8, velocity.x));

    // Distort small cells with the same advected eddies as the moving rim.
    let eddy = detail(material * 10.0, footprint * 10.0);
    let warp = vec2f(eddy, froth) * 0.013;
    let cells = cellWalls((material + warp) * 31.0, footprint * 31.0, 0.0);
    let fine = detail((material + warp) * 68.0, footprint * 68.0);
    let lace = eddy * 0.61 + fine * 0.58 + cells * 0.62 + pores * 0.18;
    let bridge = smoothstep(0.0, 0.065, edge + 0.14 * lace);
    let trail = bridge * (1.0 - smoothstep(0.06, reach, edge));
    // In a thin sheet almost all entrained air reaches the surface.
    // In deeper water only a fraction forms a continuous layer of bubbles.
    let surfaceAir = mix(breaker, breaker * min(1.0, breaker), smoothstep(0.04, cellSize, depth));
    let air = mix(smoothstep(0.008, 0.17, surfaceAir), 1.0, continuation);
    let aeration = max(trail * (0.41 + 0.59 * air), max(surfaceAir, runoff));
    let bubbles = smoothstep(0.40, 0.53, lace + 0.67 * aeration);
    let remaining = max(runoff, mix(smoothstep(0.009, 0.048, breaker), 1.0, continuation));
    let coverage = remaining * max(rim, bubbles * smoothstep(0.20, 0.34, aeration));
    // The flow grid resolves the beach slope but not individual pebbles.
    // A thin wet coating reflects the sky without carrying the foamy lip.
    let clearance = depth - scatter.height;
    let bubblesAbove = mix(1.0, smoothstep(0.0, 0.025, clearance), scatter.coverage);
    let foam = activeSurf * coverage * bubblesAbove * (1.0 - smoothstep(0.3, 1.5, footprint));
    let white = mix(vec3f(0.826, 0.844, 0.91), vec3f(0.84, 0.86, 0.92) + 0.11 * dot(normal, sun), direct);
    let frosted = white + 0.074 * fine + 0.13 * pores + 0.05 * cells;
    surface = mix(surface, frosted * light, foam);
    let exposed = scatter.coverage * smoothstep(0.0, 0.004 + blur, -clearance);
    color = mix(color, surface, water * (1.0 - exposed));

    // A broad reflection of the sunset surrounds the narrow specular streak.
    // At grazing angles the longer path through haze scatters more blue away.
    let glow = exp(-1.65 * azimuth * azimuth);
    let tint = vec3f(1.0, 0.95, 0.88) - vec3f(0.0, 0.18, 0.22) * glancing;
    let backlit = smoothstep(0.12, 0.29, hit.z) * smoothstep(0.13, 0.28, -ray.y)
                * (1.0 - smoothstep(0.35, 0.84, -ray.y));
    let sunset = color * tint + vec3f(0.14, 0.014, 0.01);
    let warm = vec3f(0.10, 0.0, 0.0) - color * vec3f(0.0, 0.15, 0.055);
    color = mix(color, mix(color, sunset, glancing) + backlit * warm, direct * glow * water * light);
  }
  if (depth < 0.005 && continuation < 1.0) {
    let exposed = (1.0 - smoothstep(0.003, 0.005, depth)) * (1.0 - continuation);
    let coverage = exposed * strandedFoam(q, width);
    if (coverage > 0.0) {
      // Blend the bright bubbles and darker sand in approximate linear light.
      let white = mix(vec3f(0.826, 0.844, 0.91), vec3f(0.96, 0.91, 0.82), direct);
      let bubbles = white * light;
      color = sqrt(mix(color * color, bubbles * bubbles, coverage));
    }
  }
  // Carry the offshore haze across the breaking waves under scattered clouds.
  let hazeRate = select(0.0022, mix(0.0022, 0.018, smoothstep(0.0, 2.8, -p.x)), view.weather.y == 1.0);
  let mist = 1.0 - exp(-hazeRate * length(p - eye().xz));
  let haze = mix(diffuse, atmosphere(vec3f(ray.x, 0.0, ray.z)), direct) * 0.49;
  return dusk(mix(color, haze, mist), vec3f(0.012, 0.02, 0.044));
}

fn shoreSurface(ray: vec3f, point: vec3f, span: vec2f, rock: vec4f, toSea: f32, pixel: f32) -> vec3f {
  var color: vec3f;
  // In calm air the band of breaking waves contracts toward shore.
  let p = point.xz;
  let zone = mix(vec2f(8.0, 16.0), vec2f(0.6, 7.0), coastBlend(p.y));
  let surf = smoothstep(zone.x, zone.y, -p.x);
  let calm = smoothstep(2.0, 6.0, -p.x);
  let offshore = mix(calm, surf, smoothstep(0.0, 7.0, view.sea.x))
               * smoothstep(0.0, 0.03, -ray.y);
  if (offshore < 1.0) { color = strand(ray, point, span, rock); }
  if (offshore > 0.0) {
    let direct = sunlight(p, point.y, max(span.x, span.y));
    color = mix(color, seaSurface(ray, toSea, pixel, direct), offshore);
  }
  return color;
}

fn litSky(ray: vec3f, pixel: f32) -> vec3f {
  var color: vec3f;
  if (offshoreStudy()) {
    color = offshoreSky(ray, pixel);
  } else {
    color = skyLight(ray, pixel);
  }
  let glow = exp(-3.0 * length(ray - sun) - 5.0 * max(ray.y, 0.0));
  let afterglow = vec3f(0.26, 0.077, -0.014) * glow;
  return dusk(color, vec3f(0.024, 0.055, 0.108) + afterglow);
}

fn initView() {
  view = View(uniforms.frame, uniforms.pose, vec4f(eyeX, lensScale, uniforms.swash.zw),
              uniforms.sea, weather);
  sun = lightDirection();
}

fn cameraEye() -> vec3f {
  var eye = vec3f(eyeX, uniforms.pose.zw);
  // Keep the crouched lens above an overtopping crest.
  if (uniforms.sea.z == -1.0 || (uniforms.sea.z == 4.0 && uniforms.swash.x > 0.0)) {
    eye.y = max(eye.y, sampleSheet(eye.xz, uniforms.swash.zw).elevation + 0.035);
  }
  return eye;
}

fn historyWeights(cell: vec2f) -> vec4f {
  let f = fract(cell);
  return vec4f(1.0 - f.x, f.x, f.x, 1.0 - f.x) * vec4f(f.yy, 1.0 - f.yy);
}

fn sampleHistory(p: vec2f, wet: bool) -> History {
  // The retreat line belongs to the bed even when the ray first hits water.
  let bank = select(p, bedPixel.point.xz, bedPixel.span.x > 0.0);
  let bedCell = (bank - view.lens.zw) / cellSize;
  let cell = (p - view.lens.zw) / cellSize;
  let grid = vec2f(textureDimensions(swashHistory));
  // Gather at the quad centre so sampler rounding never switches the
  // four corners before the bilinear weights wrap to the next cell.
  let bedCentre = (floor(bedCell) + 1.0) / grid;
  let reach = textureGather(2, swashHistory, swashSampler, bedCentre);
  let strength = textureGather(3, swashHistory, swashSampler, bedCentre);
  let uv = (cell + 0.5) / grid;
  let displacement = textureSampleLevel(swashHistory, swashSampler, uv, 0).xy;
  var record = History(displacement, reach, strength, historyWeights(bedCell));
  if (!wet) { return record; }
  // Interpolate displacement only between wet samples. Mixing in zero
  // from a dry neighbour would squeeze metres of lace into one cell.
  let centre = (floor(cell) + 1.0) / grid;
  let depth = textureGather(0, swash, swashSampler, centre);
  if (all(depth >= vec4f(0.01))) { return record; }
  let water = historyWeights(cell) * smoothstep(vec4f(0.0), vec4f(0.01), depth);
  let dx = textureGather(0, swashHistory, swashSampler, centre);
  let dz = textureGather(1, swashHistory, swashSampler, centre);
  record.displacement = vec2f(dot(water, dx), dot(water, dz)) / max(0.0001, dot(water, vec4f(1.0)));
  return record;
}

fn cameraRay(pos: vec2f, pixel: f32) -> vec3f {
  let size = view.frame.xy;
  let uv = (pos - 0.5 * size) * vec2f(pixel, -pixel);
  let yaw = view.pose.x;
  let pitch = view.pose.y;
  let forward = vec3f(sin(yaw), 0.0, cos(yaw));
  let right = vec3f(cos(yaw), 0.0, -sin(yaw));
  let up = vec3f(0.0, 1.0, 0.0);
  return normalize(right * uv.x + forward * (cos(pitch) - uv.y * sin(pitch))
                    + up * (sin(pitch) + uv.y * cos(pitch)));
}

fn dithered(pos: vec2f, color: vec3f) -> vec4f {
  let dither = (hash(vec2i(pos)) - 0.5) / 255.0;
  return vec4f(color + vec3f(dither), 1.0);
}

@fragment
fn offshoreMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  initView();
  let pixel = pixelSize();
  let ray = cameraRay(pos.xy, pixel);
  let toSea = eye().y / max(0.000001, -ray.y);
  let p = eye().xz + ray.xz * toSea;
  let span = max(fwidth(p), vec2f(0.00001));
  var color: vec3f;
  if (ray.y < 0.0) {
    let direct = sunlight(p, 0.0, max(span.x, span.y));
    color = seaSurface(ray, toSea, pixel, direct);
  } else {
    color = litSky(ray, pixel);
  }
  color = cloudLayer(ray, pixel, color);
  if (offshoreStudy() || view.sea.z == 6.0) { color = windSurf(ray, pixel, toSea, color); }
  return dithered(pos.xy, color);
}

@fragment
fn shoreMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  initView();
  let pixel = pixelSize();
  let ray = cameraRay(pos.xy, pixel);
  // Compute footprints before branching so derivatives see the entire quad.
  let eye = cameraEye();
  view.pose.z = eye.y;
  let down = bedHeight(ray.xz) - ray.y;
  let toBed = (eye.y - bedHeight(eye.xz)) / max(0.000001, down);
  let toSea = eye.y / max(0.000001, -ray.y);
  let limit = min(toBed, toSea);
  let p = eye.xz + ray.xz * limit;
  let span = max(fwidth(p), vec2f(0.00001));
  var color: vec3f;
  let bank = eye + ray * toBed;
  let landSpan = max(fwidth(bank.xz), vec2f(0.00001));
  if (down > 0.0) { bedPixel = BedPixel(bank, landSpan); }
  let water = traceSheet(eye, ray, toBed);
  let hit = rockHit(eye, ray, toBed, pixel);
  // A trough may expose sand seaward of the still-water line.
  let fallback = select(limit, toBed, limit < 22.0);
  let distance = select(fallback, water, water >= 0.0);
  let point = eye + distance * ray;
  // Interpolation of the 20 cm flow cells rounds off the fracture planes.
  // Keep the wet stone finish within half a cell of the traced surface,
  // where the sheet cannot reliably distinguish runoff from submersion.
  let wash = select(1.0, smoothstep(0.5 * cellSize, cellSize, hit.w - distance), hit.w >= 0.0);
  if (wash > 0.0) {
    if (water >= 0.0 || down > 0.0 || ray.y < 0.0) {
      let width = pixel * distance / max(0.08, abs(ray.y));
      let area = select(span, mix(vec2f(width), span, coastBlend(point.z)), water >= 0.0);
      history = sampleHistory(point.xz, water >= 0.0);
      color = shoreSurface(ray, point, area, hit, toSea, pixel);
    } else {
      color = litSky(ray, pixel);
    }
    color = cloudLayer(ray, pixel, color);
    let distant = smoothstep(21.0, 42.0, distance);
    if (distant > 0.0) {
      color = mix(color, headlands(ray, pixel, color), distant);
    }
  }
  if (wash < 1.0) {
    let rock = eye + ray * hit.w;
    let direct = sunlight(rock.xz, rock.y, pixel * hit.w);
    let stone = dusk(rockColor(hit.rgb, direct), vec3f(0.01, 0.018, 0.033));
    color = mix(stone, color, wash);
  }
  let visible = select(distance, min(distance, hit.w), hit.w >= 0.0);
  color = windSurf(ray, pixel, visible, color);
  return dithered(pos.xy, color);
}
`;
