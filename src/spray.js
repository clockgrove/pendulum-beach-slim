export const windyCamera = {
  preset: 6,
  x: 0,
  height: 4.7,
  yaw: -Math.PI / 2,
  pitch: -0.308,
  scale: 0.445,
  clouds: "clear",
};

export const sprayShader = /* wgsl */ `
// The steep part of a shoaling wave travels shoreward. Along the lip,
// different sections of the same wave are at different stages of collapse.
fn breakerLip(x: f32, z: f32, width: f32) -> vec2f {
  let t = view.frame.z;
  let phase = vec2f(z - 0.65 * t, x * 0.17 + t * 0.37);
  let group = 0.5 - 0.5 * sin(0.43 * z + 0.25 * x + 0.8 * t + 2.95);
  let boil = detail(phase * 1.3, width * 1.3);
  let chop = detail(phase * 7.0, width * 7.0);
  let height = 1.73 + 0.32 * group + 0.35 * boil + 0.10 * chop;
  return vec2f(height, group + 0.39 * boil);
}

// The front is steep at the lip and flattens into a turbulent apron.
// Carry the froth down the face, then stretch it out over the shallows.
fn breakerWater(p: vec3f, lip: vec2f, apron: f32, width: f32) -> vec3f {
  let t = view.frame.z;
  let runout = smoothstep(0.0, 1.45, apron);
  let uv = vec2f(p.z - 0.56 * t - 0.34 * p.y,
                 mix(lip.x, 1.85, runout) - p.y + apron * 1.35 - 1.52 * t);
  let drift = detail(uv * vec2f(1.2, 1.04), width);
  let q = uv + vec2f(0.35 * drift, 0.19 * detail(uv.yx * 1.85, width * 1.85));
  let eddies = detail(q * vec2f(3.0, 4.5), width * 4.5);
  let folds = detail((q + 0.054 * eddies) * 15.0, width * 15.0);
  let bubbles = noise(uv * 79.0, width * 79.0);
  let boils = 0.36 * drift + 0.27 * eddies + 0.10 * folds;
  let depth = lip.x - p.y;
  let shallow = smoothstep(0.31, 0.94, p.y / lip.x + boils * 0.5);
  let face = mix(vec3f(0.019, 0.159, 0.215), vec3f(0.211, 0.451, 0.485), shallow);
  let streak = smoothstep(0.35, 0.58, folds + 0.38 * bubbles + 0.24 * eddies);
  let gloss = streak * (0.06 + 0.74 * lip.y + 0.3 * exp(-10.0 * depth));
  let water = face + vec3f(0.042, 0.128, 0.147) * (eddies + folds * 0.4) + gloss;
  let pooled = smoothstep(0.0, 2.9, apron);
  let reflection = vec3f(0.11, 0.22, 0.29) + vec3f(0.14, 0.19, 0.26) * pooled
                 + 0.35 * folds + 0.16 * eddies;
  let run = smoothstep(0.09, 0.63, 0.709 - p.y + boils);
  let spill = smoothstep(0.58, 1.22, lip.y + 1.55 * boils + 0.02 * depth);
  let air = mix(max(run, spill), 0.49, smoothstep(-0.15, 1.7, apron - p.y + boils));
  let froth = smoothstep(0.28, 0.47, air + 1.3 * boils + 0.23 * bubbles);
  let white = vec3f(0.876, 0.885, 0.897) - pooled * vec3f(0.075, 0.029, 0.005)
            - 0.053 * run * (1.0 - pooled)
            + 0.42 * folds + 0.53 * bubbles + 0.105 * drift;
  return mix(mix(water, reflection, run), white, froth);
}

// Integrate the airborne plume along a short ballistic arc. Each sample
// looks back to the lip where droplets left the moving wave.
fn spindrift(ray: vec3f, x: f32, distance: f32, width: f32) -> f32 {
  let wind = view.sea.x * vec2f(cos(view.sea.y), sin(view.sea.y));
  let drift = 0.28 * wind - vec2f(3.2, 0.0);
  var density = 0.0;
  for (var i = 0; i < 6; i++) {
    let age = (f32(i) + 0.18) * 0.081;
    let range = (x + drift.x * age - eye().x) / ray.x;
    if (range < 0.0 || range > distance) { continue; }
    let p = eye() + range * ray;
    let z = p.z - drift.y * age;
    let lip = breakerLip(x - 3.2 * age, z, width);
    let rise = age * (3.83 - 4.9 * age);
    let y = p.y - lip.x;
    let uv = vec2f(z - view.weather.w * 0.19, y - 0.4 * view.frame.z);
    let puff = detail(uv * 2.6, width * 2.6);
    let grain = noise(uv * 88.0, width * 88.0);
    let delta = (y - rise * (0.94 + 0.71 * puff)) / (0.074 + 0.85 * age);
    let mist = exp(-delta * delta) * (1.0 - age * 1.8);
    density += mist * max(0.0, 1.0 + puff * 1.0 + 2.35 * grain) * (1.0 - 0.82 * lip.y);
  }
  return 1.0 - exp(-0.7 * density);
}

fn windSurf(ray: vec3f, pixel: f32, distance: f32, color: vec3f) -> vec3f {
  let strength = smoothstep(9.0, 22.0, view.sea.x);
  if (strength <= 0.0 || ray.x >= -0.05) { return color; }
  let front = -5.0 - 24.0 * fract((13.2 - 3.2 * view.frame.z) / 24.0);
  // Shadowed water in the lee of the break, beyond the whitewater.
  let sea = eye().y / max(0.000001, -ray.y);
  let limit = min(sea, distance);
  let lee = smoothstep(13.0, 21.0, -eye().x - ray.x * limit)
          * smoothstep(0.04, 0.16, -ray.y) * smoothstep(-0.1, 0.0, distance - sea);
  var result = mix(color, color * vec3f(0.12, 0.19, 0.33), lee);
  // Back to front, fading the outer swell in and the spent breaker out.
  for (var i = 1; i >= 0; i--) {
    let x = front - 24.0 * f32(i);
    let energy = smoothstep(5.0, 12.0, -x) * (1.0 - smoothstep(24.0, 35.0, -x));
    let range = (x - eye().x) / ray.x;
    if (energy <= 0.0 || range < 0.0 || range > 96.0) { continue; }
    let width = pixel * range;
    if (eye().y + ray.y * range > 5.0 || range > limit + 12.0 / -ray.x) { continue; }
    let lip = breakerLip(x, eye().z + ray.z * range, width);
    let top = eye().y + ray.y * range - lip.x;
    let weight = energy * smoothstep(0.05, 0.32, -ray.x);
    if (top > 2.5) { continue; }
    let base = eye().x + ray.x * limit - x;
    let apron = max(0.0, base - 0.6 * lip.x);
    if (top < width && apron < 10.0) {
      let slope = ray.x + 0.6 * ray.y;
      let hit = (x + 0.6 * (lip.x - eye().y) - eye().x) / min(slope, -0.001);
      let p = eye() + min(limit, hit) * ray;
      if (hit > 0.0 && (hit <= limit || limit == sea)) {
        let water = breakerWater(p, lip, apron, pixel * min(hit, limit));
        let mask = (1.0 - smoothstep(-width, width, top)) * (1.0 - smoothstep(5.5, 10.0, apron));
        result = mix(result, dusk(water, vec3f(0.014, 0.035, 0.071)), weight * mask);
      }
    }
    if (top > -0.1 && top < 2.5) {
      let spray = spindrift(ray, x, limit, width);
      let mist = dusk(vec3f(0.704, 0.852, 0.946), vec3f(0.06, 0.11, 0.16));
      result = mix(result, mist, weight * spray * smoothstep(-0.1, 0.0, top));
    }
  }
  return mix(color, result, strength);
}
`;
