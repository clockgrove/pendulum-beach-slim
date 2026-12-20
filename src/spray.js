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

// The aerated sheet slows as it spreads over the shallows. Advect it
// in world space so the advancing lip doesn't drag the whole apron along.
fn apronWater(p: vec3f, width: f32, sheetWidth: f32) -> vec3f {
  let flow = vec2f(0.56, 1.52);
  let stretch = vec2f(1.0, 0.74);
  let offset = p.zx - flow * view.frame.z;
  let uv = offset * stretch;
  // Average the finer bubbles over the pixel and half a frame at 30 fps.
  let span = max(sheetWidth, length(flow * stretch) / 60.0);
  let drift = detail(uv * 1.2, span * 1.2);
  let q = uv + vec2f(0.27 * drift, 0.16 * detail(uv.yx * 1.85, span * 1.85));
  let eddies = detail(q * vec2f(3.0, 4.5), span * 4.5);
  let folds = detail((q + 0.054 * eddies) * 15.0, span * 15.0);
  let gaps = smoothstep(0.02, 0.23, -0.4 * drift - 0.25 * eddies - 0.08 * folds);
  let wash = mix(vec3f(0.824, 0.856, 0.892), vec3f(0.24, 0.41, 0.54), gaps);
  // Streaks across the flow can stay fine even when the droplets travel
  // several pixels downstream. Filter each axis in its own footprint.
  let along = normalize(flow);
  let across = vec2f(along.y, -along.x);
  let streaks = vec2f(dot(offset, across), dot(offset, along)) + 0.025 * drift + 0.018 * eddies;
  let crossWidth = max(width * along.y, sheetWidth * along.x);
  let lengthWidth = max(sheetWidth, length(flow) / 60.0);
  let foam = noise(streaks * vec2f(76.0, 16.0), max(76.0 * crossWidth, 16.0 * lengthWidth));
  return wash + 0.23 * foam + 0.23 * folds + 0.1 * eddies + 0.07 * drift;
}

// Carry froth down the face before it joins the slower sheet.
fn breakerWater(p: vec3f, lip: vec2f, width: f32) -> vec3f {
  let t = view.frame.z;
  let uv = vec2f(p.z - 0.56 * t - 0.34 * p.y,
                 lip.x - p.y - 1.52 * t);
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
  let reflection = vec3f(0.11, 0.22, 0.29) + 0.35 * folds + 0.16 * eddies;
  let run = smoothstep(0.09, 0.63, 0.709 - p.y + boils);
  let spill = smoothstep(0.58, 1.22, lip.y + 1.55 * boils + 0.02 * depth);
  let air = mix(max(run, spill), 0.49, smoothstep(-0.15, 1.7, boils - p.y));
  let froth = smoothstep(0.28, 0.47, air + 1.3 * boils + 0.23 * bubbles);
  let white = vec3f(0.876, 0.885, 0.897) - 0.053 * run
            + 0.42 * folds + 0.53 * bubbles + 0.105 * drift;
  return mix(mix(water, reflection, run), white, froth);
}

fn surfLight(p: vec3f, width: f32) -> vec3f {
  let direct = sunlight(p.xz, p.y, width);
  return mix(vec3f(0.71, 0.79, 0.88), vec3f(1.0), direct);
}

// Integrate the airborne plume along a short ballistic arc. Each sample
// looks back to the lip where droplets left the moving wave.
fn spindrift(ray: vec3f, x: f32, distance: f32, width: f32) -> vec4f {
  let wind = view.sea.x * vec2f(cos(view.sea.y), sin(view.sea.y));
  let drift = 0.28 * wind - vec2f(3.2, 0.0);
  var density = 0.0;
  var moment = 0.0;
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
    let visible = smoothstep(0.0, 0.18, min(range, distance - range));
    let droplets = mist * max(0.0, 1.0 + puff + 2.35 * grain) * max(0.0, 1.0 - 0.82 * lip.y) * visible;
    density += droplets;
    moment += droplets * range;
  }
  // Sample the cloud shadow once at the centre of the visible spray.
  if (density <= 0.0) { return vec4f(0.0); }
  let p = eye() + (moment / density) * ray;
  let mist = vec3f(0.704, 0.852, 0.946) * surfLight(p, width);
  return vec4f(dusk(mist, vec3f(0.06, 0.11, 0.16)), 1.0 - exp(-0.7 * density));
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
    let crest = eye() + range * ray;
    if (crest.y > 5.5 || range > limit + 12.0 / -ray.x) { continue; }
    let lip = breakerLip(x, crest.z, width);
    let top = crest.y - lip.x;
    if (top > 2.5) { continue; }
    let weight = energy * smoothstep(0.05, 0.32, -ray.x)
               * smoothstep(0.0, 0.5, range) * (1.0 - smoothstep(80.0, 96.0, range));
    let sheet = eye() + sea * ray;
    let apron = sheet.x - x - 0.6 * lip.x;
    if (top < width && apron < 10.0) {
      let slope = ray.x + 0.6 * ray.y;
      let hit = (x + 0.6 * (lip.x - eye().y) - eye().x) / min(slope, -0.001);
      if (hit > 0.0 && (hit <= limit || limit == sea)) {
        // Extend each projection across the toe. Clipping either texture at
        // the nearer hit would turn the streaks abruptly at the waterline.
        let spread = min(2.5 * lip.x, 5.5);
        let runout = smoothstep(-spread, spread, apron);
        var water = vec3f(0.0);
        if (runout < 1.0) {
          water = breakerWater(eye() + hit * ray, lip, pixel * hit);
        }
        if (runout > 0.0) {
          let sheetWidth = pixel * sea / max(0.05, -ray.y);
          water = mix(water, apronWater(sheet, pixel * sea, sheetWidth), runout);
        }
        let visible = min(limit, hit);
        water *= surfLight(eye() + visible * ray, pixel * visible);
        let mask = (1.0 - smoothstep(-width, width, top)) * (1.0 - smoothstep(5.5, 10.0, apron));
        result = mix(result, dusk(water, vec3f(0.014, 0.035, 0.071)), weight * mask);
      }
    }
    if (top > -0.1 && top < 2.5) {
      let spray = spindrift(ray, x, limit, width);
      let fade = smoothstep(-0.1, 0.0, top) * (1.0 - smoothstep(1.8, 2.5, top));
      result = mix(result, spray.rgb, weight * spray.a * fade);
    }
  }
  return mix(color, result, strength);
}
`;
