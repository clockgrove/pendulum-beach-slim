export const sceneShader = /* wgsl */ `
struct View {
  frame: vec4f,  // width, height, seconds, seed
  pose: vec4f,   // yaw, pitch, eye height, distance along the strand
}
@group(0) @binding(0) var<uniform> view: View;

@vertex
fn vertexMain(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32(index & 1u), f32(index >> 1u));
  return vec4f(corner * 4.0 - 1.0, 0.0, 1.0);
}

const sun = vec3f(-0.257, 0.082, 0.963);
const gold = vec3f(1.0, 0.68, 0.32);

fn hash(cell: vec2i) -> f32 {
  var n = bitcast<u32>(cell.x) * 1597334677u + bitcast<u32>(cell.y) * 3812015801u;
  n = (n ^ bitcast<u32>(view.frame.w)) * 2246822519u;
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

// Colours here are in display space for the unorm canvas.
fn atmosphere(ray: vec3f) -> vec3f {
  let angle = length(ray - sun);
  let height = max(ray.y, 0.0);
  let glow = exp(-2.9 * angle);
  let horizon = vec3f(0.33, 0.35, 0.37) + vec3f(0.52, 0.22, 0.11) * glow;
  let haze = mix(vec3f(0.65, 0.66, 0.64), vec3f(1.04, 0.72, 0.52), glow);
  let high = mix(vec3f(0.42, 0.58, 0.625), vec3f(0.23, 0.43, 0.62), height);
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
  let cloudUV = ray.xz / (h + 0.07) * vec2f(1.6, 0.62);
  let cirrus = detail(cloudUV, pixel / ((h + 0.07) * (h + 0.07)));
  sky += vec3f(0.09, 0.07, 0.05) * smoothstep(0.03, 0.6, cirrus)
       * smoothstep(0.0, 0.13, h) * exp(-3.2 * h);
  sky += gold * 0.25 * exp(-68.0 * angle);
  sky = mix(sky, vec3f(1.0, 1.0, 0.93), 1.0 - smoothstep(0.008 - pixel, 0.008 + pixel, angle));
  return sky;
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
    let light = exp(-2.8 * length(ray - sun));
    // Use the angular face of the slope so the ridges do not stretch along a tangent.
    let face = vec2f(bearing + 5.2 * k, ray.y);
    let gully = face + vec2f(ray.y * 0.38 + ridges * 0.007, relief * 0.025);
    let folds = detail(gully * vec2f(47.0, 31.0), pixel * 56.0);
    let brush = detail(face * 172.0, pixel * 172.0);
    let sunlit = smoothstep(0.02, 0.53, folds + 0.35 * brush);
    var rock = vec3f(0.33, 0.305, 0.314) - vec3f(0.084, 0.077, 0.082) * k;
    rock += (sunlit * 0.095 + brush * 0.148 + folds * 0.057) * vec3f(1.0, 0.76, 0.52);
    let haze = vec3f(0.64, 0.53, 0.50) + vec3f(0.48, 0.24, 0.09) * light;
    rock = mix(rock, haze, (0.48 - k * 0.19) * (1.0 - smoothstep(0.0, 0.25, ray.y)));
    color = mix(color, rock, mask);
  }
  return color;
}

fn sand(p: vec2f, footprint: f32, dry: f32) -> vec3f {
  let drift = detail(p * vec2f(1.4, 0.81), 1.4 * footprint);
  let grain = noise(p * 187.0, 187.0 * footprint);
  let ripples = detail(p * vec2f(3.6, 1.7), 3.6 * footprint);
  let phase = p.x * 55.0 + p.y * 9.0 + 11.0 * drift + 5.0 * ripples;
  let ripple = (sin(phase) - 0.31 * sin(phase * 2.0)) * (1.0 - smoothstep(0.01, 0.055, footprint));
  var color = mix(vec3f(0.38, 0.286, 0.235), vec3f(0.57, 0.43, 0.325), dry);
  color += (drift * 0.124 + ripple * dry * (0.045 + ripples * 0.09) + ripples * 0.075) * vec3f(1.0, 0.83, 0.64);
  color += vec3f(grain * 0.28 + noise(p * 47.0, 47.0 * footprint) * 0.122);
  return color;
}

fn strand(ray: vec3f, p: vec2f, span: vec2f, pixel: f32) -> vec3f {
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
  let deep = smoothstep(0.0, 2.8, -x);
  let dry = smoothstep(1.0, 3.7, x + 0.34 * froth + 0.36 * coast);
  // A second, coarser set of capillaries stays resolved at grazing angles.
  let scales = vec2f(0.92, 1.68);
  let riffles = detail(p * scales - vec2f(0.34 * t, 0.09 * t), span.x * 0.48 + span.y * 0.73);
  let dunes = detail(p * vec2f(0.72, 0.27), span.x * 0.72 + span.y * 0.27);
  let bed = sand(p, footprint, dry) + vec3f(0.124, 0.10, 0.082) * dunes * dry;
  let mirror = vec3f(ray.x, -ray.y, ray.z);
  let reflected = atmosphere(mirror);
  let glancing = pow(1.0 - abs(ray.y), 3.0);
  let wet = (1.0 - dry) * (0.13 + 0.69 * glancing);
  var color = mix(bed, reflected, wet);
  let azimuth = length(normalize(ray.xz + vec2f(0.000001)) - normalize(sun.xz));
  color += gold * wet * exp(-24.0 * azimuth - 9.0 * abs(mirror.y - sun.y));

  if (depth > -blur - 0.08) {
    // Projected ripples stretch into short horizontal lines towards the horizon.
    let chop = detail(p * vec2f(2.7, 5.8) - t * vec2f(0.91, 0.74), 4.0 * footprint);
    let facets = noise(p * vec2f(7.0, 25.0) + vec2f(chop * 1.3, -t * 1.26), 18.0 * footprint);
    let swell = detail(p * vec2f(0.46, 0.21) - vec2f(0.41 * t, 0.0), 0.46 * footprint);
    let wave = x * 1.48 + swell * 1.48 + chop * 0.32 - t * 1.28 + p.y * 0.10 + riffles * 0.48;
    let crest = (1.0 - smoothstep(0.07, 0.80 + blur, abs(sin(wave * 0.5))))
              * (1.0 - smoothstep(0.4, 2.8, blur));
    // As the projected waves become subpixel, resolve small glints by their angular size.
    let offshore = smoothstep(0.025, 0.35, footprint) * deep;
    let seaUV = vec2f(atan2(ray.z, -ray.x), ray.y);
    let wavelets = detail(seaUV * vec2f(79.0, 312.0) - vec2f(t * 0.22, t * 0.59), pixel * 312.0);
    let slope = chop * 0.72 + facets * 0.49 + swell * 0.34 + riffles * 0.48
              + 0.15 * sin(wave) * crest + offshore * wavelets * 0.79;
    let dark = vec3f(0.105, 0.184, 0.197) + vec3f(0.05, 0.115, 0.093) * crest;
    let sea = mix(dark, reflected, clamp(0.07 + 0.29 * glancing + slope * 0.63, 0.0, 0.82));
    let shallows = mix(bed * vec3f(0.82, 0.92, 0.96), reflected, clamp(0.22 + 0.6 * glancing + slope * 0.19, 0.0, 0.9));
    var surface = mix(shallows, sea, deep);

    let streak = exp(-pow(azimuth / (0.045 + abs(ray.y) * 0.39), 2.0));
    let flash = smoothstep(0.16, 0.42, slope + facets * 0.43 + riffles * 0.42);
    surface += streak * (gold * 0.19 + vec3f(1.0, 0.85, 0.59) * flash * 1.3)
             * exp(-3.6 * abs(ray.y + sun.y));
    color = mix(color, surface, water);

    let lace = froth + riffles * 0.53 + noise(foamUV * 42.0, 42.0 * footprint) * 0.42;
    let rim = 1.0 - smoothstep(0.007, 0.04 + blur, abs(depth));
    let rafts = 0.91 * exp(-3.5 * abs(depth)) + 0.52 * exp(-0.8 * abs(depth));
    let breaker = crest * smoothstep(0.6, 2.0, -x) * (1.0 - smoothstep(8.0, 25.0, -x));
    let bubbles = smoothstep(0.47, 0.85, lace + rafts * 0.60 + breaker * 0.68 + swell * 0.48);
    let foam = max(rim * 0.92, water * bubbles) * (1.0 - smoothstep(0.12, 1.2, blur));
    let white = mix(vec3f(0.69, 0.68, 0.65), vec3f(0.99, 0.86, 0.69), 0.47 + lace * 0.67);
    color = mix(color, white, foam);
  }
  let mist = 1.0 - exp(-0.0022 * length(p - vec2f(0.0, view.pose.w)));
  return mix(color, atmosphere(vec3f(ray.x, 0.0, ray.z)) * 0.49, mist);
}

@fragment
fn fragmentMain(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = view.frame.xy;
  let pixel = max(0.96 / size.y, 0.73 / size.x);
  let uv = (pos.xy - 0.5 * size) * vec2f(pixel, -pixel);
  let yaw = view.pose.x;
  let pitch = view.pose.y;
  let forward = vec3f(sin(yaw), 0.0, cos(yaw));
  let right = vec3f(cos(yaw), 0.0, -sin(yaw));
  let up = vec3f(0.0, 1.0, 0.0);
  let ray = normalize(right * uv.x + forward * (cos(pitch) - uv.y * sin(pitch))
                    + up * (sin(pitch) + uv.y * cos(pitch)));

  // The beach rises inland at about 3 degrees. Compute derivatives before
  // branching at the horizon so every quad has valid texture footprints.
  let down = max(ray.x * 0.055, 0.0) - ray.y;
  let distanceToBed = view.pose.z / max(down, 0.0001);
  let p = ray.xz * distanceToBed + vec2f(0.0, view.pose.w);
  let span = max(fwidth(p), vec2f(0.00001));
  var color: vec3f;
  if (down > 0.0) {
    color = strand(ray, p, span, pixel);
  } else {
    color = skyLight(ray, pixel);
  }
  color = headlands(ray, pixel, color);
  let dither = (hash(vec2i(pos.xy)) - 0.5) / 255.0;
  return vec4f(color + vec3f(dither), 1.0);
}
`;
