import { grid } from "./swash.js";

export const surf = /* wgsl */ `
struct Swash {
  layers: array<vec4f, ${2 * grid.width * grid.rows}>,
  moisture: array<f32, ${grid.width * grid.rows}>,
}
@group(0) @binding(2) var<storage,read> swash: Swash;

fn gridPosition(p: vec2f) -> vec2f {
  let cell = vec2f(${grid.dx},${grid.dz});
  let start = vec2f(${grid.x0},frame.z0);
  return clamp((p-start)/cell, vec2f(0.), vec2f(${grid.width - 1.001},${grid.rows - 1.001}));
}

fn sampleGrid(p: vec2f, offset: u32) -> vec4f {
  let q = gridPosition(p);
  let i = offset + u32(q.y)*${grid.width}u + u32(q.x);
  let j = i + ${grid.width}u;
  let f = fract(q);
  return mix(mix(swash.layers[i],swash.layers[i+1u],f.x),
             mix(swash.layers[j],swash.layers[j+1u],f.x),f.y);
}

fn sandMoisture(p: vec2f) -> f32 {
  let q = gridPosition(p);
  let i = u32(q.y)*${grid.width}u + u32(q.x);
  let j = i + ${grid.width}u;
  let f = fract(q);
  return mix(mix(swash.moisture[i],swash.moisture[i+1u],f.x),
             mix(swash.moisture[j],swash.moisture[j+1u],f.x),f.y);
}

fn water(p: vec2f) -> vec4f {
  return sampleGrid(p,0u);
}

fn freeSurface(p: vec2f) -> vec4f {
  return sampleGrid(p,${grid.width * grid.rows}u);
}

fn localWater(p: vec2f) -> f32 {
  return smoothstep(${grid.x0},-6.,p.x)*(1.-smoothstep(11.,15.,abs(p.y-frame.along)));
}

// Two overlapping cycles of advection keep local shear from stretching
// the froth indefinitely. Follow the measured current in both directions.
fn lace(p: vec2f, velocity: vec2f) -> f32 {
  let phase = fract(frame.time*1.35);
  let a = p - velocity*(phase-.5)*.74;
  let b = p - velocity*(fract(phase+.5)-.5)*.74;
  let scale = vec2f(21.,25.);
  return mix(detail(a*scale + gradient(a*31.)*.32),
             detail(b*scale + gradient(b*31.)*.32),abs(phase*2.-1.));
}

fn wash(p: vec2f, sample: vec4f, film: vec3f, ground: vec3f,
        footprint: f32, light: f32) -> vec3f {
  if (sample.x < .0001) { return ground; }
  let flow = sample.yz;
  let grit = noise(p*970.);
  let swirl = detail(p*vec2f(6.,4.)-frame.time*.23);
  let chop = detail(p*vec2f(19.,13.)+swirl*2.);
  // Reconstruct the millimetre-deep contact line. Small variations in
  // grain height scallop the wet/dry contour below the grid spacing.
  let d = sample.x - .004 + .005*(swirl-.5) + .0022*(chop-.5) + .0006*(grit-.5);
  let aa = .00024 + min(.004,footprint*.08);
  let wet = smoothstep(-aa,aa,d);
  let aeration = sample.w;
  let rush = smoothstep(-.24,.35,flow.x);
  let rim = (1.-smoothstep(.00082,.0016+aa,abs(d-.0013))) * smoothstep(.0001,.002,sample.x);
  let cells = lace(p,flow);
  let thin = 1.-smoothstep(.018,.038,d);
  let density = .113*thin + .34*(swirl-.5) + .11*(chop-.5);
  let web = smoothstep(.49,.56,cells+density+.14*(grit-.5));
  let strands = smoothstep(.37,.68,chop+.35*(cells-.5));
  let fringe = smoothstep(.003,.006,d);
  let raft = max(strands,fringe)*web*(1.-smoothstep(.018,.045,d))*(.28+.72*rush);
  let white = smoothstep(.1,.64,aeration) * smoothstep(.24,.61,cells+.22*aeration);
  let bubbles = max(rim*(.36+.64*rush),max(raft,white)*wet);
  let diffuse = mix(vec3f(1.,.916,.81),vec3f(.90,.92,1.),frame.day);
  let bubbleLight = 1.006+.21*(chop-.5)+.18*(grit-.5)+.18*(cells-.5);
  let tint = diffuse*bubbleLight*(.51+.49*light);
  return mix(mix(ground,film,wet),tint,bubbles);
}
`;
