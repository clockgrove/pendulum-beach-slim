import { debrisShader } from "./debris.js";
import { rockShader } from "./rocks.js";
import { terrainShader } from "./terrain.js";

export const sceneShader = /* wgsl */ `
struct View {
  frame: vec4f,  // width, height, seconds, seed
  pose: vec4f,   // yaw, pitch, eye height, distance along the strand
  lens: vec4f,   // eye x, vertical span at unit distance, padding
  sea: vec4f,    // wind speed, heading, study, quality tier
  weather: vec4f, // dusk, cloud cover, wind displacement in metres (x, z)
}

// Only the per-frame fields travel in the uniform buffer.
struct ViewUniforms {
  frame: vec4f,
  pose: vec4f,
  sea: vec4f,
  weather: vec4f,
}
@group(0) @binding(0) var<uniform> uniforms: ViewUniforms;
var<private> view: View;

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
  let rise = cloudHeight - eye().y;
  if (view.weather.y == 0.0 || rise * ray.y <= 0.0) { return background; }
  let h = max(abs(ray.y), 0.015);
  let reach = abs(rise) / h;
  let q = cloudPoint(eye().xz + ray.xz * reach);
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
  let speed = view.sea.x;
  let energy = 0.08 + 1.84 * speed / (speed + 7.0);
  let stretch = 1.0 / (0.65 + 0.35 * energy);
  let grazing = max(-ray.y, 0.0001);
  let width = pixel * distance;
  let footprint = width / grazing;

  let swell = waves(vec4f(0.3721, 0.5248, 0.8869, 1.2668) * stretch,
                    vec4f(-0.095, -0.247, -0.0133, -0.2436) * stretch,
                    randomPhase(0) + vec4f(2.563, 0.408, 1.438, 4.794),
                    energy * vec4f(0.20, 0.168, 0.113, 0.066), footprint);
  let chop = waves(vec4f(1.62, 2.49, 3.47, 4.12), vec4f(0.68, -1.01, 1.74, -3.21),
                   randomPhase(1), energy * vec4f(0.028, 0.017, 0.011, 0.008), footprint);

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

// Return bed coordinates and the length of the submerged ray. The wash
// above still water is a thin film directly on the exposed slope.
fn bedRay(p: vec2f, ray: vec3f, normal: vec3f) -> vec3f {
  let direction = refract(ray, normal, 1.0 / 1.333);
  let path = max(0.0, -bedHeight(p)) / (bedHeight(direction.xz) - direction.y);
  return vec3f(p + direction.xz * path, path);
}

fn throughWater(bed: vec3f, path: f32) -> vec3f {
  let green = vec3f(0.093, 0.34, 0.271);
  let blue = vec3f(0.035, 0.205, 0.342);
  let scattered = mix(green, blue, smoothstep(0.33, 1.02, path));
  let transmission = exp(-3.1 * path * smoothstep(0.0, 0.32, path));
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
fn lightNet(uv: vec2f, width: f32) -> f32 {
  if (width >= 0.25) { return 0.0; }
  let cell = vec2i(floor(uv));
  let local = fract(uv) - 0.5;
  var nearest = vec2f(4.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let offset = vec2i(x, y);
      let id = cell + offset;
      let phase = 6.283185 * vec2f(hash(id), hash(id + vec2i(41, 9)));
      let centre = vec2f(offset) + 0.36 * sin(phase + vec2f(1.43, 1.77) * view.frame.z);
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
  let depth = max(0.0, -bedHeight(bed));
  let direct = smoothstep(0.55, 1.0, light) * smoothstep(0.0, 0.055, depth);
  if (direct <= 0.0 || footprint >= 0.02) { return 0.0; }
  let source = bed + sun.xz * (1.13 * depth);
  let bend = shallowRipples(source, footprint);
  let uv = source * vec2f(9.1, 12.4) + 0.79 * bend - vec2f(0.68, 0.16) * view.frame.z;
  let broad = lightNet(uv, 12.4 * footprint);
  let fine = lightNet(uv * 3.6 + 1.4 * bend + 0.9 * view.frame.z, 45.0 * footprint);
  let strength = detail(source * 9.4 - view.frame.z * 0.47, 9.4 * footprint);
  let shoal = 1.0 - smoothstep(0.064, 0.104, depth + 0.028 * strength);
  let focus = smoothstep(-0.27, 0.17, strength + bend.x * 0.44);
  return direct * (broad * (0.38 + 0.88 * focus) * (1.0 - 0.46 * shoal)
                 + fine * shoal * (0.76 - 0.57 * focus));
}

fn submergedSand(hit: vec3f, footprint: f32, direct: f32) -> vec3f {
  let p = hit.xy;
  let light = rockLight(vec3f(p.x, bedHeight(p), p.y), footprint, direct);
  let pigment = sand(p, footprint, 0.0);
  let ridges = sin(p.x * 69.0 + 5.0 * detail(p * 5.2, footprint * 5.2) + p.y * 24.0);
  let relief = ridges * (1.0 - smoothstep(0.004, 0.026, footprint));
  let base = pigment * 0.69 + vec3f(0.291, 0.231, 0.111) + 0.044 * relief;
  let focused = vec3f(0.56, 0.525, 0.45) * caustics(p, footprint, light * direct);
  let sandColor = mix(pigment, base, smoothstep(0.0, 0.064, hit.z));
  let lit = mix(sandColor.g * vec3f(0.76, 0.83, 0.92), sandColor, direct) * light + focused;
  return throughWater(lit, hit.z);
}

fn strand(ray: vec3f, p: vec2f, span: vec2f, pixel: f32, direct: f32) -> vec3f {
  let t = view.frame.z;
  let footprint = max(span.x, span.y);
  let coast = detail(vec2f(0.42, p.y * 0.057), span.y * 0.057);
  let along = abs(p.y - view.pose.w);
  let x = p.x - 1.4 * coast + 0.00044 * along * along / (1.0 + 0.0016 * along);
  let wash = sin(0.83 * t - 0.47 * p.y + coast * 2.0);
  let edge = -0.26 + wash * 0.47 + 0.24 * noise(vec2f(p.y * 1.52, t * 0.4), 1.52 * span.y);
  let foamUV = p - vec2f(wash * 0.24, 0.034 * t);
  let froth = detail(foamUV * 6.6, 6.6 * footprint);
  let depth = edge - x + froth * 0.10;
  let blur = span.x + span.y * 0.25;
  let water = smoothstep(-blur, blur, depth);
  let dry = smoothstep(1.0, 3.7, x + 0.34 * froth + 0.36 * coast);
  // A second, coarser set of capillaries stays resolved at grazing angles.
  let scales = vec2f(0.92, 1.68);
  let riffles = detail(p * scales - vec2f(0.34 * t, 0.09 * t), span.x * 0.48 + span.y * 0.73);
  let dunes = detail(p * vec2f(0.72, 0.27), span.x * 0.72 + span.y * 0.27);
  let ground = sand(p, footprint, dry) + vec3f(0.124, 0.10, 0.082) * dunes * dry;
  let bed = debris(p, ray, footprint, ground, direct);
  let mirror = vec3f(ray.x, -ray.y, ray.z);
  let diffuse = vec3f(0.416, 0.472, 0.51);
  let reflected = mix(diffuse, atmosphere(mirror), direct);
  let glancing = pow(1.0 - abs(ray.y), 3.0);
  let wet = (1.0 - dry) * (0.13 + 0.69 * glancing);
  let grit = noise(p * 17.0, min(span.x, span.y) * 13.0);
  let sandGrey = vec3f(0.438, 0.385, 0.365) + (bed.g - 0.43) * 0.78 + grit * 0.18;
  let fill = select(1.0, 0.5, view.weather.y == 1.0);
  let ambient = select(sandGrey * vec3f(0.76, 0.83, 0.92) * fill, sandGrey, view.weather.y == 2.0);
  let sandLight = mix(ambient, bed, direct);
  var color = mix(sandLight, reflected, wet);
  let azimuth = length(normalize(ray.xz + vec2f(0.000001)) - normalize(sun.xz));
  color += direct * gold * wet * exp(-24.0 * azimuth - 9.0 * abs(mirror.y - sun.y));

  let receiver = vec3f(p.x, max(0.0, bedHeight(p)), p.y);
  let light = rockLight(receiver, footprint, direct);
  color *= light;
  if (depth > -blur - 0.08) {
    // Projected ripples stretch into short horizontal lines towards the horizon.
    let chop = detail(p * vec2f(2.7, 5.8) - t * vec2f(0.91, 0.74), 4.0 * footprint);
    let swell = detail(p * vec2f(0.46, 0.21) - vec2f(0.41 * t, 0.0), 0.46 * footprint);
    let wave = x * 1.48 + swell * 1.48 + chop * 0.32 - t * 1.28 + p.y * 0.10 + riffles * 0.48;
    let crest = (1.0 - smoothstep(0.07, 0.80 + blur, abs(sin(wave * 0.5))))
              * (1.0 - smoothstep(0.4, 2.8, blur));
    let normal = shallowNormal(p, sqrt(span.x * span.y));
    let hit = bedRay(p, ray, normal);
    var bottom = sandLight * light;
    if (hit.z > 0.0) {
      bottom = submergedSand(hit, footprint + pixel * hit.z, direct);
    }
    let reflection = waterReflection(ray, normal, pixel);
    // At low angles a pixel spans many facets. Average the sky across
    // them, keeping broken glints on the longer, still visible waves.
    let rough = smoothstep(0.011, 0.052, footprint);
    let road = exp(-pow(azimuth / (0.042 + 0.37 * abs(ray.y)), 2.0));
    let flash = smoothstep(0.17, 0.44, chop + riffles + 0.38 * swell);
    let haze = reflected * vec3f(0.71, 0.68, 0.81) + direct * road * (0.11 + 1.1 * flash) * gold;
    let sky = mix(mix(diffuse, reflection.rgb, direct), haze, rough);
    let fresnel = clamp(reflection.a + rough * (0.24 * riffles + 0.15 * swell), 0.0, 1.0);
    let surface = mix(bottom, sky * light, fresnel);
    color = mix(color, surface, water);

    let lace = froth + riffles * 0.53 + noise(foamUV * 42.0, 42.0 * footprint) * 0.42;
    let rim = 1.0 - smoothstep(0.007, 0.04 + blur, abs(depth));
    let rafts = 0.91 * exp(-3.5 * abs(depth)) + 0.52 * exp(-0.8 * abs(depth));
    let breaker = crest * smoothstep(0.6, 2.0, -x) * (1.0 - smoothstep(8.0, 25.0, -x));
    let bubbles = smoothstep(0.47, 0.85, lace + rafts * 0.60 + breaker * 0.68 + swell * 0.48);
    let breaking = smoothstep(0.26, 0.89, max(rafts, breaker));
    let foam = max(rim * 0.92, water * bubbles * breaking) * (1.0 - smoothstep(0.12, 1.2, blur));
    let white = mix(vec3f(0.69, 0.68, 0.65), vec3f(0.99, 0.86, 0.69), 0.47 + lace * 0.67);
    color = mix(color, mix(vec3f(0.59, 0.62, 0.65), white, direct) * light, foam);

    // A broad reflection of the sunset surrounds the narrow specular streak.
    // At grazing angles the longer path through haze scatters more blue away.
    let glow = exp(-1.65 * azimuth * azimuth);
    let tint = vec3f(1.0, 0.95, 0.88) - vec3f(0.0, 0.18, 0.22) * glancing;
    let backlit = smoothstep(0.12, 0.29, hit.z) * smoothstep(0.13, 0.28, -ray.y)
                * (1.0 - smoothstep(0.35, 0.84, -ray.y));
    let sunset = color * tint + vec3f(0.14, 0.014, 0.01);
    let warm = vec3f(0.10, 0.0, 0.0) - color * vec3f(0.0, 0.15, 0.055);
    color = mix(color, mix(color, sunset, glancing) + backlit * warm, direct * glow * max(water, foam) * light);
  }
  // Carry the offshore haze across the breaking waves under scattered clouds.
  let hazeRate = select(0.0022, mix(0.0022, 0.018, smoothstep(0.0, 2.8, -x)), view.weather.y == 1.0);
  let mist = 1.0 - exp(-hazeRate * length(p - eye().xz));
  let haze = mix(diffuse, atmosphere(vec3f(ray.x, 0.0, ray.z)), direct) * 0.49;
  return dusk(mix(color, haze, mist), vec3f(0.012, 0.02, 0.044));
}

fn shoreSurface(ray: vec3f, p: vec2f, span: vec2f, toSea: f32, pixel: f32, direct: f32) -> vec3f {
  var color: vec3f;
  // In calm air the band of breaking waves contracts toward shore.
  let surf = smoothstep(8.0, 16.0, -p.x);
  let calm = smoothstep(2.0, 6.0, -p.x);
  let offshore = mix(calm, surf, smoothstep(0.0, 7.0, view.sea.x));
  if (offshore < 1.0) { color = strand(ray, p, span, pixel, direct); }
  if (offshore > 0.0) {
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
  view = View(uniforms.frame, uniforms.pose, vec4f(eyeX, lensScale, 0.0, 0.0),
              uniforms.sea, uniforms.weather);
  sun = lightDirection();
}

@fragment
fn fragmentMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  initView();
  let size = view.frame.xy;
  let pixel = max(view.lens.y / size.y, 0.73 / size.x);
  let uv = (pos.xy - 0.5 * size) * vec2f(pixel, -pixel);
  let yaw = view.pose.x;
  let pitch = view.pose.y;
  let forward = vec3f(sin(yaw), 0.0, cos(yaw));
  let right = vec3f(cos(yaw), 0.0, -sin(yaw));
  let up = vec3f(0.0, 1.0, 0.0);
  let ray = normalize(right * uv.x + forward * (cos(pitch) - uv.y * sin(pitch))
                    + up * (sin(pitch) + uv.y * cos(pitch)));

  // The visible surface is the higher of the sloping bed and sea level.
  // Compute footprints before branching so derivatives see the entire quad.
  let shore = view.sea.z == 0.0 || view.sea.z == 4.0;
  let eye = vec3f(view.lens.x, view.pose.zw);
  let down = bedHeight(ray.xz) - ray.y;
  let toBed = (eye.y - bedHeight(eye.xz)) / max(0.000001, down);
  let toSea = eye.y / max(0.000001, -ray.y);
  let limit = min(toBed, toSea);
  let p = eye.xz + ray.xz * select(toSea, limit, shore);
  let span = max(fwidth(p), vec2f(0.00001));
  var color: vec3f;
  if (!shore) {
    if (ray.y < 0.0) {
      let direct = sunlight(p, 0.0, max(span.x, span.y));
      color = seaSurface(ray, toSea, pixel, direct);
    } else {
      color = litSky(ray, pixel);
    }
    color = cloudLayer(ray, pixel, color);
  } else {
    let hit = rockHit(eye, ray, limit, pixel);
    color = hit.rgb;
    if (hit.w < 0.0) {
      if (down > 0.0 || ray.y < 0.0) {
        let direct = sunlight(p, max(0.0, bedHeight(p)), max(span.x, span.y));
        color = shoreSurface(ray, p, span, toSea, pixel, direct);
      } else {
        color = litSky(ray, pixel);
      }
      color = cloudLayer(ray, pixel, color);
      let distant = smoothstep(21.0, 42.0, limit);
      if (distant > 0.0) {
        color = mix(color, headlands(ray, pixel, color), distant);
      }
    } else {
      let point = eye + ray * hit.w;
      let direct = sunlight(point.xz, point.y, pixel * hit.w);
      let shade = hit.g * vec3f(0.66, 0.75, 0.8);
      color = dusk(mix(shade, color, direct), vec3f(0.01, 0.018, 0.033));
    }
  }
  let dither = (hash(vec2i(pos.xy)) - 0.5) / 255.0;
  return vec4f(color + vec3f(dither), 1.0);
}
`;
