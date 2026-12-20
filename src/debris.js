import { bedHeight } from "./terrain.js";

// A pocket of shell hash trapped in the shingle. Offsets and radii in metres
// in the tangent plane of the beach. A negative centre height embeds the rim.
const pocket = [2.5, -5];
export const detailCamera = {
  x: pocket[0],
  y: bedHeight(...pocket) + 0.36,
  z: pocket[1] - 0.0075,
  yaw: 0,
  pitch: -1.55,
  scale: 1,
};

function piece(x, z, a, b, h, angle, kind, tint) {
  return {
    center: [pocket[0] + x, -h * 0.24, pocket[1] + z],
    radii: [a, h, b],
    angle,
    kind,
    tint,
  };
}

export const shingle = [
  piece(-0.012, 0.001, 0.046, 0.052, 0.033, 0.47, "cockle", 0.42),
  piece(-0.056, -0.032, 0.06, 0.067, 0.022, -0.34, "stone", 0.34),
  piece(0.051, 0.052, 0.061, 0.039, 0.017, -0.55, "valve", 0.68),
  piece(-0.072, 0.094, 0.039, 0.08, 0.027, -0.67, "stone", 0.88),
  piece(-0.163, 0.001, 0.036, 0.05, 0.019, -0.61, "cockle", 0.92),
  piece(0.075, -0.049, 0.041, 0.025, 0.012, 0.38, "valve", 0.27),
];

function shape({ center, radii, angle, kind, tint }) {
  const axis = [Math.cos(angle), Math.sin(angle)];
  return `Item(vec3f(${center}), vec3f(${radii}), vec2f(${axis}), ${kind}, ${tint})`;
}

export const debrisShader = /* wgsl */ `
const stone = 0i;
const cockle = 1i;
const valve = 2i;
struct Item {
  center: vec3f,
  radii: vec3f,
  axis: vec2f,
  kind: i32,
  tint: f32,
}
struct Scatter {
  item: Item,
  surface: vec3f,
  distance: f32,
  shade: f32,
  contact: f32,
}

fn toUnit(item: Item, v: vec3f) -> vec3f {
  let u = item.axis;
  return vec3f(dot(v.xz, u), v.y, dot(v.xz, vec2f(-u.y, u.x))) / item.radii;
}

// Both the eye ray and the sunlight start on the sloping bed. In each
// item's unit sphere, closest approach gives the chord and the penumbra.
fn visit(s: ptr<function, Scatter>, item: Item, p: vec2f, eye: vec3f, light: vec3f, pixel: f32) {
  let r = toUnit(item, vec3f(p.x, 0, p.y) - item.center);
  let l = toUnit(item, light);
  let along = max(0.0, -dot(r, l) / dot(l, l));
  let separation = length(r + along * l);
  let blur = (pixel + 0.012 * along) / item.radii.x;
  (*s).shade = min((*s).shade, smoothstep(1.0 - blur, 1.0 + blur, separation));
  (*s).contact = min((*s).contact, smoothstep(0.91, 1.23, length(r)));
  let v = toUnit(item, eye);
  let vv = dot(v, v);
  let rv = dot(r, v);
  let chord = rv * rv + vv * (1.0 - dot(r, r));
  if (chord > 0.0) {
    let t = (sqrt(chord) - rv) / vv;
    if (t > (*s).distance) {
      (*s).distance = t;
      (*s).surface = r + v * t;
      (*s).item = item;
    }
  }
}

fn shingleColor(s: Scatter, eye: vec3f, pixel: f32, direct: f32) -> vec3f {
  let item = s.item;
  let q = s.surface;
  let uv = q.xz * item.radii.xz + item.center.xz;
  let cloud = detail(uv * 79.0, pixel * 79.0);
  let grain = noise(uv * 1700.0, pixel * 1500.0);
  let fleck = noise(uv * 640.0, pixel * 640.0);
  var n = q;
  var pigment: vec3f;
  if (item.kind == stone) {
    let warm = mix(vec3f(0.25, 0.198, 0.19), vec3f(0.50, 0.39, 0.33), item.tint);
    pigment = mix(warm, vec3f(0.304, 0.289, 0.312), smoothstep(0.6, 0.82, item.tint));
    let seam = abs(sin(uv.x * 90.0 + uv.y * 32.0 + 2.7 * cloud));
    pigment += vec3f(0.105 * cloud + 0.13 * fleck + 0.245 * grain
             + 0.085 * smoothstep(0.87, 1.0, item.tint) * exp(-18.0 * seam)
             + 0.22 * smoothstep(0.38, 0.52, grain + fleck));
    n += vec3f(cloud, grain, fleck) * 0.29;
  } else {
    // Fan the ribs from the hinge and stripe the raised lips with growth lines.
    let fan = item.kind == valve;
    let phase = select(25.0 * (q.z + 0.23 * q.x * q.x),
                       23.0 * atan2(q.x, q.z + 1.25), fan) + cloud * 1.1;
    let ridge = cos(phase);
    let striae = sin(phase * 3.0 + 2.1 * fleck) + sin(q.x * 129.0 + phase + cloud * 7.0);
    let ivory = vec3f(0.97, 0.915, 0.846);
    let rust = mix(vec3f(0.89, 0.52, 0.379), vec3f(0.99, 0.795, 0.415), item.tint);
    let band = smoothstep(-0.32, 0.28, ridge + 0.19 * striae + 0.2 * cloud);
    pigment = select(mix(rust, ivory, band), ivory + vec3f(0.01, 0.04, 0.08), fan);
    pigment += vec3f(0.044 * striae + 0.067 * grain + 0.042 * cloud);
    n += select(vec3f(0.32 * q.x, 0, 1), vec3f(1, 0, -q.x), fan)
       * (1.03 * sin(phase) + 0.19 * striae);
  }

  n /= item.radii;
  let u = item.axis;
  let world = u * n.x + vec2f(-u.y, u.x) * n.z;
  let normal = normalize(vec3f(world.x - bedHeight(vec2f(n.y, 0)), n.y, world.y));
  let diffuse = direct * max(0.0, dot(normal, sun));
  let gloss = direct * pow(max(dot(normal, normalize(sun + eye)), 0.0), 48.0);
  let ambient = select(vec3f(0.88, 0.868, 0.93), vec3f(0.841, 0.845, 0.92), item.kind != stone);
  let contact = smoothstep(0.24, 0.64, q.y);
  return (pigment * (ambient + 0.535 * diffuse * gold) + 0.32 * gloss * gold)
       * (0.50 + 0.50 * contact);
}

// Broken fragments between the larger stones, with a lit edge and a
// recessed dark joint. Jitter both their centres and their widths.
fn chips(p: vec2f, pixel: f32, direct: f32) -> vec3f {
  let cell = vec2i(floor(p * 64.0));
  var nearest = 1.0;
  var tint = 0.0;
  var face = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let id = cell + vec2i(i, j);
      let v = p * 64.0 - vec2f(id) - vec2f(0.15) - 0.7 * vec2f(hash(id), hash(id + vec2i(211)));
      let d = length(v) / (0.18 + 0.47 * hash(id + vec2i(181)));
      if (d < nearest) {
        nearest = d;
        tint = hash(id + vec2i(35));
        face = dot(v, sun.xz);
      }
    }
  }
  let grit = noise(p * 1140.0, pixel * 1140.0);
  let chip = mix(vec3f(0.17, 0.15, 0.16), vec3f(0.79, 0.60, 0.44), tint * tint * tint);
  let edge = 1.0 - smoothstep(0.74, 1.0, nearest);
  return mix(vec3f(0.104, 0.077, 0.069), chip * (0.82 + direct * face), edge) + vec3f(0.15 * grit);
}

struct Debris {
  color: vec3f,
  coverage: f32,
  height: f32,
}

fn debris(bed: vec2f, ray: vec3f, footprint: f32, base: vec3f, direct: f32) -> Debris {
  let eye = vec3f(-ray.x, bedHeight(ray.xz) - ray.y, -ray.z);
  if (bed.x < 0.31 || footprint > 0.032 || eye.y < 0.23) { return Debris(base, 0, 0); }
  // Distort the bed coordinates for both rays so chipped outlines also
  // break up the contact line. Filter the small chips at walking height.
  let warp = vec2f(detail(bed * 33.0, footprint * 33.0),
                   detail(bed * 33.0 + vec2f(71.0), footprint * 33.0));
  let p = bed + warp * 0.009;
  let light = vec3f(sun.x, sun.y - bedHeight(sun.xz), sun.z);
  let pocketDistance = length(p - vec2f(${pocket}));
  let dense = 1.0 - smoothstep(0.29, 0.49, pocketDistance);
  var s: Scatter;
  s.shade = 1.0;
  s.contact = 1.0;
  if (pocketDistance < 0.53) {
    let group = array(${shingle.map(shape).join(",\n                       ")});
    for (var i = 0u; i < ${shingle.length}u; i++) {
      visit(&s, group[i], p, eye, light, footprint);
    }
  }

  // Rows follow the sunlight so only a narrow strip can cast onto this point.
  let axis = normalize(sun.zx * vec2f(1, -1));
  let rows = mat2x2f(axis, vec2f(-axis.y, axis.x));
  let cell = vec2i(floor((p * rows) / 0.098));
  for (var j = -1; j <= 4; j++) {
    for (var i = -1; i <= 1; i++) {
      let id = cell + vec2i(i, j);
      let jitter = vec2f(hash(id), hash(id + vec2i(0, 179))) - 0.5;
      let c = rows * ((vec2f(id) + 0.5 + 0.56 * jitter) * 0.098);
      let d = length(c - vec2f(${pocket}));
      let density = 1.0 - smoothstep(0.29, 0.49, d);
      if (c.x < 0.45 || d < 0.11 || hash(id + vec2i(135)) > 0.044 + density) { continue; }
      let tint = hash(id + vec2i(237, 0));
      let r = 0.013 + 0.041 * mix(hash(id + vec2i(778)), 1.0, density * 0.49);
      let angle = 6.28 * hash(id + vec2i(125, 12));
      let kind = select(stone, select(valve, cockle, tint > 0.78), hash(id + vec2i(119)) < 0.15);
      let item = Item(vec3f(c.x, -0.126 * r, c.y), r * vec3f(0.55 + 0.44 * tint, 0.53, 1),
                      vec2f(cos(angle), sin(angle)), kind, tint);
      visit(&s, item, p, eye, light, footprint);
    }
  }
  var color = base;
  if (dense > 0.0) {
    color = mix(base, chips(p, footprint, direct), dense);
  }
  let shade = mix(1.0, s.shade, direct);
  color *= mix(vec3f(0.51, 0.58, 0.71), vec3f(1), shade) * (0.46 + 0.54 * s.contact);
  let hit = s.distance > 0.0;
  if (hit) {
    color = shingleColor(s, -ray, footprint, direct);
  }
  let fade = smoothstep(0.23, 0.34, eye.y) * (1.0 - smoothstep(0.008, 0.032, footprint));
  return Debris(mix(base, color, fade), select(0.0, fade, hit), s.distance * eye.y);
}
`;
