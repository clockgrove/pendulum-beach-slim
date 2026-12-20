// Ellipsoids split along bedding and fracture planes in unit coordinates.
// Each row clips to dot(local, normal) <= offset.
const cuts = [
  [0, 0, -1, 0.83],
  [-0.78, 0.4, -0.48, 0.78],
  [0.82, 0.23, -0.52, 0.81],
  [0.29, 1, -0.21, 0.86],
  [-0.2, 0.63, 0.79, 0.82],
  [-0.32, 1, 0.11, 0.89],
  [-1, 0.03, 0.28, 0.91],
];

// Metres in world space. For water, heightAt returns the elevation of
// the roof, or null outside the footprint. Clip to the local bed.
function boulder(x, y, z, rx, ry, rz, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  function heightAt(worldX, worldZ) {
    const dx = worldX - x;
    const dz = worldZ - z;
    const u = (c * dx + s * dz) / rx;
    const v = (c * dz - s * dx) / rz;
    const square = 1 - u * u - v * v;
    if (square < 0) return null;
    const h = Math.sqrt(square);
    let top = h;
    for (const [a, b, d, offset] of cuts) {
      const room = offset - a * u - d * v;
      if (b > 0) top = Math.min(top, room / b);
      else if (room < 0) return null;
    }
    return top < -h ? null : y + top * ry;
  }
  return { x, y, z, rx, ry, rz, c, s, heightAt };
}

const reef = boulder(-1.48, 0.07, 4.85, 1.03, 0.74, 0.93, 0);
export const rocks = [
  reef,
  boulder(-2.52, -0.06, 4.26, 0.68, 0.43, 0.59, 0.65),
  boulder(-1.02, 0.02, 4.08, 0.37, 0.24, 0.47, -0.45),
  boulder(2.1, 0.045, 6.5, 1.16, 1.13, 0.81, 0.24),
  boulder(2.96, 0.14, 6.47, 0.49, 0.57, 0.52, -1.8),
  boulder(1.55, 0.06, 5.63, 0.44, 0.31, 0.33, -0.29),
  boulder(4.92, 0.18, 12.23, 1.52, 0.59, 0.87, -1.31),
  boulder(-2.77, -0.1, -5.4, 0.85, 0.32, 0.61, -0.38),
  boulder(-2.82, -0.06, -4.5, 0.87, 0.32, 0.51, 0.37),
  boulder(-0.64, -0.04, -2.84, 0.24, 0.16, 0.26, 0.17),
  boulder(-4.38, -0.16, -5.9, 0.38, 0.26, 0.35, -1.12),
  boulder(-3.98, -0.21, -6.08, 0.36, 0.28, 0.22, 0.24),
];

export const wetCamera = {
  x: -3.65,
  y: 0.515,
  z: -7,
  yaw: -0.069,
  pitch: -0.038,
  scale: 1.08,
};
export const colonyCamera = {
  x: reef.x + 0.076,
  y: 0.271,
  z: reef.z - reef.rz * 0.83 - 0.32,
  yaw: 0,
  pitch: 0,
  scale: 0.54,
};

const stones = rocks.map(
  ({ x, y, z, rx, ry, rz, c, s }) =>
    `Boulder(vec3f(${x}, ${y}, ${z}), vec3f(${rx}, ${ry}, ${rz}), vec2f(${c}, ${s}))`,
);

export const rockShader = /* wgsl */ `
struct Boulder {
  center: vec3f,
  radii: vec3f,
  axis: vec2f,
}
const boulders = array(${stones.join(",\n")});
const fractures = array(${cuts.map((row) => `vec4f(${row.join(", ")})`).join(",\n")});

fn stoneLocal(v: vec3f, b: Boulder) -> vec3f {
  return vec3f(dot(v.xz, b.axis), v.y, dot(v.zx, b.axis * vec2f(1, -1))) / b.radii;
}

fn rockLight(point: vec3f, footprint: f32, direct: f32) -> f32 {
  var light = 1.0;
  for (var i = 0; i < ${rocks.length}; i++) {
    let b = boulders[i];
    let origin = stoneLocal(point - b.center, b);
    let direction = stoneLocal(sun, b);
    let t = max(0.0, -dot(origin, direction) / dot(direction, direction));
    let radius = min(b.radii.x, b.radii.z);
    let width = 0.006 + t * 0.018 + min(footprint, radius);
    let gap = (length(origin + t * direction) - 1.0) * radius;
    let shadow = mix(1.0 - 0.45 * direct, 1.0, smoothstep(-width, width, gap));
    let contact = smoothstep(0.78, 1.23, length(origin));
    light = min(light, shadow * (0.5 + 0.5 * contact));
  }
  return light;
}

// Irregular whorls of glossy bladder wrack, with ridges down each blade.
fn wrack(uv: vec2f, grit: f32, grain: f32) -> vec3f {
  let p = vec2f(uv.x - uv.y * 0.35 + 0.004*sin(uv.y*113.0+uv.x*86.0), uv.y) * vec2f(70, 31) + vec2f(grit * 0.2);
  var best = 3.0;
  var blade = vec2f(0);
  var hue = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let cell = vec2i(floor(p)) + vec2i(i,j);
      let r = hash(cell);
      let q = p - vec2f(cell) - vec2f(r, hash(cell + vec2i(88,3)));
      let u = q.x + q.y * (r - 0.5) + 0.14 * sin(q.y * 6.0 + 8.0*r);
      let d = vec2f(u * (1.78 + q.y), q.y * 1.32);
      let score = length(d) - r * 0.28;
      if (score < best) {
        best = score;
        blade = d;
        hue = r;
      }
    }
  }
  let dome = 1.0 - smoothstep(0.12, 0.95, best);
  let fold = 0.5 + 0.5 * cos(blade.x * 7.4 + hue * 5.0);
  let gloss = length(blade + vec2f(0.28, -0.2) + vec2f(grain * 0.29));
  return vec3f(0.026,0.029,0.023) + vec3f(0.264,0.28,0.133) * dome
       * (0.33 + 0.39*hue + 0.41*fold + grit*0.44 + grain*0.45)
       + vec3f(0.64,0.85,0.89) * (exp(-53.0*gloss*gloss) + 0.12*fold*dome);
}

fn acorn(uv: vec2f, rock: vec3f, grain: f32, grit: f32, footprint: f32) -> vec3f {
  // Stagger rows, then jitter both centres and shell sizes. Search nearby
  // cells so overlapping skirts and cast shadows cross cell boundaries.
  let pitch = 0.013;
  let grid = uv / pitch;
  let p = grid + smoothstep(0.55,2.5,length(grid)) * vec2f(0.35*sin(grid.y*1.23),0.29*sin(grid.x*1.53));
  var color = rock;
  var shade = 1.0;
  var nearest = 2.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let cell = vec2i(round(p)) + vec2i(i,j);
      let r = hash(cell);
      let v = hash(cell + vec2i(3,24));
      let offset = vec2f(f32(cell.y & 1) * 0.24, 0) + (vec2f(r,v) - vec2f(0.5)) * 0.54;
      let center = vec2f(cell) + select(offset, vec2f(0), all(cell == vec2i(0)));
      if (length(center + vec2f(2.1,2.2)) > 3.1 + 0.84 * v) { continue; }
      let q = p - center;
      let radius = select(0.397 + 0.24*hash(cell + vec2i(17,2)), 0.55, all(cell == vec2i(0)));
      shade = min(shade, 0.39 + 0.61*smoothstep(radius, radius+0.14, length(q - vec2f(0.17,-0.14))));
      let a = atan2(q.y, q.x + 0.00001);
      // Radial ridges converge toward the lid. Fade each band before
      // its phase advances half a turn across a pixel.
      let angle = footprint / max(pitch * length(q), 0.00001);
      let plates = cos(a*6.0 + r*4.0) * (1.0 - smoothstep(1.5, 3.14, 6.0 * angle));
      let ribs = cos(a*28.0 + plates + grain) * (1.0 - smoothstep(1.5, 3.14, 28.0 * angle));
      let d = length(q) / radius + 0.027*plates + 0.017*ribs + grain*0.05 + 0.09*sin(2.0*a + v*6.28);
      if (d > 1.0 || d >= nearest) { continue; }
      nearest = d;
      let edge = smoothstep(0.72, 1.0, d);
      let stripe = 0.08*ribs + 0.09*plates + 0.29*grain + 0.14*grit;
      let wall = 0.972 + stripe - edge*(0.35 + q.x - q.y);
      let slit = abs(dot(q, vec2f(sin(v*6.28), cos(v*6.28))) + 0.018*grit);
      let lid = vec3f(0.47,0.46,0.41) * (0.85 + stripe + q.y)
              * smoothstep(0.002,0.03,slit) * (1.0 - smoothstep(0.29,0.41,d));
      color = mix(lid, vec3f(1.0,0.927,0.78)*wall, smoothstep(0.41,0.49,d));
    }
  }
  return select(rock * shade, color, nearest <= 1.0);
}

fn stoneColor(b: Boulder, local: vec3f, normal: vec3f, point: vec3f, ray: vec3f, pixel: f32) -> vec3f {
  let n = normal / b.radii;
  let N = normalize(vec3f(n.x*b.axis.x - n.z*b.axis.y, n.y, dot(n.xz, b.axis.yx)));
  let f = pixel / max(0.15, -dot(ray,N));
  let height = clamp(0.25,b.center.y + 0.21*b.radii.y,b.center.y + 0.8*b.radii.y);
  // Wrap the tide band onto both faces so adjoining rocks cannot bury the only colony.
  let wrap = max(0.0, 0.83 - abs(local.z))*b.radii.z * smoothstep(0.02,0.22,height);
  let uv = vec2f((local.x - 0.24*b.axis.y)*b.radii.x, point.y - height + wrap*0.61);
  let p = point.xy + point.z*vec2f(0.43,0.77);
  let fault = detail(p * 7.0, f*7.0);
  let layers = detail(vec2f(p.x, p.y - p.x*0.22 + 0.05*fault)*vec2f(11,68), f*68.0);
  let grit = detail(p*211.0, f*211.0);
  let grain = noise(p*2370.0, f*2370.0);
  let relief = 0.54*fault + 0.36*layers + 0.47*grit + 0.41*grain;
  let wetLine = point.y + 0.056*fault + 0.016*layers;
  // The three upper fracture planes meet at about 0.895 vertical radii.
  // Compress the last wet-to-dry transition on barely emergent crowns.
  let crown = b.center.y + 0.895*b.radii.y;
  let cap = smoothstep(0.90,0.99,point.y / crown + 0.035*fault + 0.01*layers);
  let damp = max(cap,smoothstep(0.186,0.242,wetLine));
  let exposure = wetLine + 0.135*detail(p*2.3,f*2.3) + 0.022*point.x;
  let dry = max(cap,smoothstep(0.36,0.62,exposure));
  let lit = max(0.0,dot(N,sun) + 0.37*relief);
  let wet = vec3f(0.112,0.091,0.067);
  let base = mix(mix(wet,vec3f(0.373,0.381,0.338),damp),vec3f(0.574,0.496,0.41) * (1.0 + 0.15*b.axis.y),dry);
  let glint = pow(max(0.0, dot(reflect(ray,N),sun) + 0.06*relief), 54.0);
  var color = base * (vec3f(1.0 + relief + 0.25*N.y) + gold*lit*0.82)
            + gold*(glint*0.34 + smoothstep(0.42,0.72,relief)*0.25)*(1.0-dry);
  let tide = (1.0-cap) * smoothstep(-0.08,-0.01,point.y-height) * (1.0-smoothstep(0.385,0.505,wetLine));
  if (tide > 0.0) {
    let colonyDistance = length(uv + vec2f(0.026,0.025)) + 0.012*grit;
    let visibility = 1.0-smoothstep(0.001,0.005,f);
    let flecks = detail(uv*63.0,f*63.0) + 0.52*grit;
    let margin = colonyDistance + (1.0-visibility)*(0.012 + flecks*0.055);
    let cover = smoothstep(0.052,0.069,margin) * smoothstep(-0.27,0.13,0.13+fault+layers*0.4);
    let weed = cover * (1.0-smoothstep(0.12,0.52,length(uv)+fault*0.3+layers*0.14));
    var living = vec3f(0.20,0.22,0.12) * (1.0+relief);
    if (visibility > 0.0) {
      living = mix(living,wrack(uv,grit,grain),visibility);
    }
    if (colonyDistance < 0.08) {
      let density = (1.0-smoothstep(0.017,0.062,margin)) * (1.0-smoothstep(0.058,0.08,colonyDistance));
      let shells = mix(color,vec3f(0.49,0.44,0.36)*(1.0+relief-0.92*flecks),density);
      color = mix(color,mix(shells,acorn(uv,color,grain,grit,f),visibility),tide*(0.29+0.71*damp));
    }
    color = mix(color,living*(0.44+0.56*damp),weed*tide);
  }
  return color * (0.43 + 0.57*smoothstep(0.0,0.12,point.y - max(bedHeight(point.xz),0.0)));
}

fn rockHit(eye: vec3f, ray: vec3f, limit: f32, pixel: f32) -> vec4f {
  var index = -1;
  var closest = limit;
  var normal = vec3f(0);
  var local = vec3f(0);
  for (var i = 0; i < ${rocks.length}; i++) {
    let b = boulders[i];
    let o = stoneLocal(eye - b.center,b);
    let d = stoneLocal(ray,b);
    let dd = dot(d,d);
    let mid = -dot(o,d) / dd;
    let foot = o + d*mid;
    let square = (1.0-dot(foot,foot))/dd;
    if (square <= 0.0) { continue; }
    var lo = mid - sqrt(square);
    var hi = mid + sqrt(square);
    if (lo >= closest || hi <= 0.0) { continue; }
    var face = o + lo*d;
    for (var j = 0; j < ${cuts.length}; j++) {
      let plane = fractures[j];
      let denom = dot(plane.xyz,d);
      let room = plane.w-dot(plane.xyz,o);
      if (abs(denom) < 0.000001) {
        if (room < 0.0) { hi = -1.0; }
      } else if (denom > 0.0) {
        hi = min(hi,room/denom);
      } else if (room/denom > lo) {
        lo = room/denom;
        face = plane.xyz;
      }
    }
    if (lo > 0.0 && lo < hi && lo < closest) {
      closest = lo;
      normal = face;
      index = i;
      local = o + lo*d;
    }
  }
  if (index < 0) { return vec4f(0,0,0,-1); }
  let point = eye + ray*closest;
  return vec4f(stoneColor(boulders[index],local,normal,point,ray,pixel*closest),closest);
}
`;
