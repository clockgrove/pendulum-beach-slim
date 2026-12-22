import { grid } from "./swash.js";

export const surf = /* wgsl */ `
@group(0) @binding(2) var<storage,read> swash: array<vec4f>;

fn sampleGrid(p: vec2f, offset: u32) -> vec4f {
  let cell = vec2f(${grid.dx},${grid.dz});
  let start = vec2f(${grid.x0},frame.z0);
  let q = clamp((p-start)/cell, vec2f(0.), vec2f(${grid.width - 1.001},${grid.rows - 1.001}));
  let i = offset + u32(q.y)*${grid.width}u + u32(q.x);
  let j = i + ${grid.width}u;
  let f = fract(q);
  return mix(mix(swash[i],swash[i+1u],f.x),mix(swash[j],swash[j+1u],f.x),f.y);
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

fn surfaceFoam(p: vec2f) -> vec3f {
  return sampleGrid(p,${2 * grid.width * grid.rows}u).xyz;
}

// Interpolation across a wet rock step can put tracer on top of the
// solid ledge. Keep the impact froth on the water side of the step.
fn aeration(p: vec2f, sample: vec4f, amount: f32) -> f32 {
  let relief = freeSurface(p).x-sample.x-bed(p);
  let waterSide = 1.-smoothstep(.015,.08,relief);
  return max(sample.w,amount*waterSide*.76);
}

// The two closest bubbles share a wall. Wrinkle those walls on a
// finer scale and let gaps open in them as the mixture drains.
fn cellWall(q: vec2f) -> f32 {
  let p = q + .22*gradient(q*.79) + .12*gradient(q*2.2);
  let tile = floor(p);
  var near = vec2f(8.);
  for (var i=0; i<9; i++) {
    let k = tile + vec2f(f32(i%3),f32(i/3))-1.;
    let centre = k+.15+.7*vec2f(hash(k),hash(k+27.));
    let d = dot(p-centre,p-centre);
    near = vec2f(min(near.x,d),min(near.y,max(near.x,d)));
  }
  return 1.-smoothstep(.02,.24,near.y-near.x);
}

// Cross-fade two backtraces before either folds over in strong shear.
// The velocity gradient stretches the bubbles along the spreading sheet.
fn lace(p: vec2f, velocity: vec2f, amount: f32, footprint: f32) -> f32 {
  let phase = fract(frame.time*.83);
  let a = p - velocity*(phase-.5)*1.205;
  let b = p - velocity*(fract(phase+.5)-.5)*1.205;
  let blend = smoothstep(.1,.9,abs(phase*2.-1.));
  let scale = vec2f(21.,25.);
  let pattern = mix(detail(a*scale + gradient(a*31.)*.32),
                    detail(b*scale + gradient(b*31.)*.32),blend);
  let resolved = (1.-smoothstep(.002,.012,footprint))*(1.-smoothstep(.22,.48,amount));
  if (resolved<=0.) { return pattern; }
  let wall = mix(cellWall(a*scale),cellWall(b*scale),blend);
  return pattern + resolved*.21*(wall-.18);
}

fn stranded(p: vec2f, ground: vec3f, footprint: f32, light: f32) -> vec3f {
  let line = surfaceFoam(p).yz;
  if (line.y < .015) { return ground; }
  let reach = line.x/line.y;
  if (abs(p.x-reach)>.15) { return ground; }
  let bare = 1.-smoothstep(.001,.004,water(vec2f(reach,p.y)).x);
  let curl = detail(p*vec2f(9.,6.));
  let grain = noise(p*840.);
  let edge = p.x-reach+.09*(curl-.5)+.016*(detail(p*62.)-.5);
  let width = .005+.081*curl*curl;
  let feather = .004+min(.025,footprint);
  let band = 1.-smoothstep(width-feather,width+feather,abs(edge));
  let bubbles = detail(p*65.)+.3*cellWall(p*52.)+.19*(grain-.5);
  let coverage = smoothstep(.54,.71,bubbles+line.y*.51+.55*(curl-.5));
  let tint = mix(vec3f(1.,.916,.81),vec3f(.9,.92,1.),frame.day);
  return mix(ground,tint*(.83+.23*grain)*(.51+.49*light),
    bare*band*coverage*smoothstep(.015,.3,line.y));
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
  let amount = surfaceFoam(p).x;
  let air = aeration(p,sample,amount);
  let rush = smoothstep(-.24,.35,flow.x);
  let rim = (1.-smoothstep(.00082,.0016+aa,abs(d-.0013))) * smoothstep(.0001,.002,sample.x);
  let cells = lace(p,flow,amount,footprint);
  let thin = 1.-smoothstep(.018,.038,d);
  let density = .157*thin - .19*(1.-smoothstep(.035,.18,amount)) + .34*(swirl-.5) + .11*(chop-.5);
  let web = smoothstep(.49,.56,cells+density+.14*(grit-.5));
  let strands = smoothstep(.37,.68,chop+.35*(cells-.5));
  let fringe = smoothstep(.002,.0045,d);
  let raft = max(strands,fringe)*web*(1.-smoothstep(.018,.045,d))*(.28+.72*rush);
  let white = smoothstep(.13,.49,air+.18*(swirl-.5)) *
    smoothstep(.28,.57,cells+.21*air+.18*(chop-.5));
  let bubbles = max(rim*(.36+.64*rush),max(raft,white)*wet)*smoothstep(.006,.085,amount);
  let diffuse = mix(vec3f(1.,.916,.81),vec3f(.90,.92,1.),frame.day);
  let bubbleLight = 1.006+.21*(chop-.5)+.18*(grit-.5)+.18*(cells-.5);
  let tint = diffuse*bubbleLight*(.51+.49*light);
  return mix(mix(ground,film,wet),tint,bubbles);
}
`;
