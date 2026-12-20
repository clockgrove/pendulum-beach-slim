const grade = 0.055;

// Metres above still water. The same bed continues under the surf.
export function bedHeight(x, z) {
  return grade * x;
}

export const dryCamera = {
  x: 8,
  y: bedHeight(8, 1.44) + 0.35,
  z: 1.44,
  yaw: 1.309,
  pitch: -0.448,
  scale: 0.795,
};

export const terrainShader = /* wgsl */ `
fn bedHeight(xz: vec2f) -> f32 {
  return ${grade} * xz.x;
}

fn sand(p: vec2f, footprint: f32, dry: f32) -> vec3f {
  let wind = vec2f(0.259, -0.966);
  let uv = vec2f(dot(p, wind), dot(p, vec2f(-wind.y, wind.x)));
  let drift = detail(uv * vec2f(1.6, 1.7), 1.7 * footprint);
  let folds = detail(uv * vec2f(4.1, 6.0), 6.0 * footprint);
  let phase = uv.x * 58.0 + drift * 4.3 + folds * 1.3;

  // Steep slip faces cut off the grazing sun. The long windward slope
  // catches a broader highlight. Both flatten out in the wash.
  // A second, shorter train splits occasional crests where the wind drifts.
  // Lose the shorter wavelength first as the surface recedes.
  let split = smoothstep(0.22, 0.5, drift - 0.46 * folds)
            * (1.0 - smoothstep(0.002, 0.015, footprint));
  let crest = 0.5 + 0.5 * mix(cos(phase), -cos(2.0 * phase), 0.82 * split);
  let face = crest * crest * crest;
  let height = 1.0 + 0.33 * folds - 0.21 * drift;
  let slope = height * ((face * face - 0.226) * 0.29 - 0.034 * sin(phase));
  let incidence = sun.y - bedHeight(sun.xz);
  let direct = max(0.0, incidence + slope * dot(wind, sun.xz));
  let relief = dry * (1.0 - smoothstep(0.004, 0.036, footprint));
  var color = mix(vec3f(0.38, 0.286, 0.235), vec3f(0.545, 0.434, 0.31), dry);
  color += (direct - incidence) * vec3f(1.15, 0.81, 0.32) * relief;
  color += (drift * 0.064 + folds * 0.04) * vec3f(1.0, 0.83, 0.64);

  let flecks = noise(p * 63.0, 63.0 * footprint);
  let skew = mat2x2f(0.8, 0.6, -0.6, 0.8) * p;
  let clusters = noise(skew * 103.0, 103.0 * footprint) * smoothstep(0.002, 0.004, footprint);
  let grit = noise(uv * 265.0, 265.0 * footprint);
  let quartz = noise(skew * 1120.0, 1120.0 * footprint);
  color += (0.10 * flecks + 0.18 * clusters + 0.26 * grit + 0.38 * quartz) * vec3f(1.0, 0.91, 0.78);
  return color;
}
`;
