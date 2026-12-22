// Wind travels towards +x (the beach) at zero degrees. The presets only
// change the observer, light and wind, never the surface implementation.
const cameras = {
  beach: [0, -.09, 1.65, .38, .97, -.231, 0, 6],
  sea: [-1.54, -.145, 2.8, -90, 1.15, -1.77, 0, 6],
  glitter: [-1.57, -.092, 2, -90, 1.85, -1.57, 1, 5],
  swell: [-1.57, -.12, 5, -90, 2.55, -1.82, 2, 10],
  storm: [-1.57, -.025, 6, -90, 1.62, -2, 3, 17],
};

export function conditions(params) {
  const name = params.get("view");
  const [yaw, pitch, height, x, zoom, sun, light, speed] =
    Object.hasOwn(cameras, name) ? cameras[name] : cameras.beach;
  const number = (key, fallback) => {
    const value = Number(params.get(key) ?? fallback);
    return Number.isFinite(value) ? value : fallback;
  };
  const wind = Math.min(25, Math.max(0, number("wind", speed)));
  const angle = number("direction", 8) % 360 * Math.PI / 180;
  return { yaw, pitch, height, x, zoom, sun, light, wind, angle };
}

export function grid(width, height) {
  // Each instance is one ring of a triangle strip, outside in. A low eye
  // can still see a crest above the horizon, even behind the initial view.
  const scale = Math.min(1, Math.max(.15, Math.max(width, height) / 1920));
  return [Math.round(960 * scale), Math.round(450 * scale)];
}

export const ocean = /* wgsl */ `
struct Surface {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) slope: vec2f,
  @location(2) swell: f32,
}

fn windAxis() -> vec2f {
  return vec2f(cos(frame.angle),-sin(frame.angle));
}

fn origin() -> vec2f {
  return vec2f(frame.x, frame.along + frame.seed*7.31);
}

fn intensity() -> f32 {
  return sqrt(frame.wind/10.);
}

// Superpose deep-water modes (omega² = g k). A phase-locked second
// harmonic sharpens peaks. Different bearings and wavelengths let groups
// build and disperse without translating or repeating a patch of ocean.
fn waves(p: vec2f, radius: f32) -> vec4f {
  let wind = windAxis();
  let side = vec2f(-wind.y,wind.x);
  var h = 0.;
  var slope = vec2f(0.);
  var swell = 0.;
  let energy = .09 + .91*intensity();
  for (var i=0; i<15; i++) {
    let j = f32(i);
    let k = .208 * exp2(.397*j) * (1.14-.26*intensity());
    let spread = sin(2.31*j+.5)*(.14+.034*j);
    let dir = normalize(wind+spread*side);
    // Remove modes before the radial tessellation undersamples them.
    let keep = 1.-smoothstep(.72,2.7,k*radius*8.6/frame.rings);
    let a = energy*keep*(.034+.052*exp(-.19*(j-2.)*(j-2.)))/k;
    let phase = dot(dir,p)*k - frame.time*sqrt(9.81*k) + j*j*1.713;
    let c = cos(phase);
    let dh = a*(c+.22*(c*c-.5));
    h += dh;
    slope -= dir*(a*k*sin(phase)*(1.+.44*c));
    if (i<6) { swell += dh; }
  }
  return vec4f(h,slope,swell);
}

@vertex fn seaVertex(@builtin(vertex_index) index: u32,
                     @builtin(instance_index) ring: u32) -> Surface {
  let n = f32(ring + index%2u);
  let bearing = 6.2831853*fract(f32(index/2u)/frame.sectors);
  let radius = select(.12*exp(8.6*(1.-n/frame.rings)), 50000., n==0.);
  let delta = radius*vec2f(sin(bearing),cos(bearing));
  let p = origin()+delta;
  let far = 1.-smoothstep(40.,120.,radius/frame.eye);
  let lift = smoothstep(1.,10.,-p.x)*far;
  let w = waves(p,radius)*lift;
  var v: Surface;
  v.offset = vec3f(delta.x,w.x-frame.eye,delta.y);
  v.slope = w.yz;
  v.swell = w.w;
  let basis = camera();
  let local = v.offset * basis;
  let xy = local.xy*2.*focal()/frame.size;
  v.position = vec4f(xy,local.z*.5,local.z);
  return v;
}

// Derivative of smooth value noise. Use the same random height field
// for both components so the little facets have consistent normals.
fn gradient(p: vec2f) -> vec2f {
  let cell = floor(p);
  let a = hash(cell);
  let b = hash(cell+vec2f(1,0));
  let c = hash(cell+vec2f(0,1));
  let d = hash(cell+1.);
  let f = fract(p);
  let w = f*f*(3.-2.*f);
  return 6.*f*(1.-f)*vec2f(mix(b-a,d-c,w.y),mix(c-a,d-b,w.x));
}

fn ripples(p: vec2f, footprint: f32) -> vec2f {
  let u = windAxis();
  let basis = mat2x2f(u,vec2f(-u.y,u.x));
  let q = p*basis;
  var slope = vec2f(0.);
  var freq = 1.35;
  let drift = frame.time*vec2f(.86,.13);
  let bend = noise(q*.93-drift);
  for (var i=0; i<6; i++) {
    let weight = 1.-smoothstep(.21,1.,footprint*freq);
    let st = q*freq*vec2f(1.,.61)+2.2*bend-drift*sqrt(freq);
    slope += weight*gradient(st+f32(i)*27.);
    freq *= 2.17;
  }
  return basis*(slope*vec2f(.092,.056))*(.11+.89*intensity());
}

fn lighting(ray: vec3f, slope: vec2f, swell: f32, footprint: f32) -> vec3f {
  let n = normalize(vec3f(-slope.x,1.,-slope.y));
  let light = sunlight();
  let facing = clamp(dot(n,-ray),0.,1.);
  let reflected = reflect(ray,n);
  let fresnel = .035+.965*pow(1.-facing,5.);
  let backlit = pow(max(0.,dot(normalize(ray.xz),normalize(light.xz))),4.);
  let steep = smoothstep(.06,.39,facing+ray.y);
  let through = steep*backlit*smoothstep(-.22,.63,swell);
  var deep = vec3f(.018,.124,.178)+vec3f(.05,.38,.17)*through;
  var ambient = mix(vec3f(.13,.23,.33),vec3f(.64,.68,.71),
    smoothstep(.01,.34,reflected.y));
  ambient += vec3f(.24,.088,.01)*backlit;
  if (frame.light==1.) {
    deep = vec3f(.071,.06,.069)+vec3f(.24,.32,.052)*through;
    ambient = mix(vec3f(.11,.085,.09),vec3f(.4,.32,.26),
      smoothstep(.015,.42,reflected.y));
  }
  if (frame.light==2.) {
    deep = vec3f(.135,.161,.08)+vec3f(.46,.5,.15)*through;
    ambient = mix(vec3f(.61,.61,.56),vec3f(1.,.95,.79),
      smoothstep(.01,.28,reflected.y));
  }
  if (frame.light==3.) {
    deep = vec3f(.29,.39,.37);
    ambient = vec3f(.53,.59,.6)+.15*reflected.y;
  }
  var color = mix(deep,ambient,sqrt(fresnel));
  // Unresolved facet slopes broaden the half-vector lobe. The angular
  // spread of a reflected sun increases with elevation of the viewer.
  let halfVector = normalize(light-ray);
  let mismatch = halfVector.xz/halfVector.y+slope;
  let variance = .00042+(.001+.01*intensity())*smoothstep(.006,.42,footprint);
  let glint = exp(-.5*dot(mismatch,mismatch)/variance);
  let sparkle = .023*glint/(variance+.0018);
  let amber = vec3f(1.,.59,.19);
  if (frame.light!=3.) {
    color += 1.-exp(-sparkle*amber*vec3f(1.,.67,.3));
  }
  return color;
}

@fragment fn seaFragment(v: Surface) -> @location(0) vec4f {
  let ray = normalize(v.offset);
  let p = origin()+v.offset.xz;
  if (p.x>-.2) { discard; }
  let distance = length(v.offset);
  let footprint = distance/focal()/max(.035,abs(ray.y));
  let far = smoothstep(40.,120.,distance/frame.eye);
  let slope = v.slope+ripples(p,footprint)*(1.-far);
  var color = lighting(ray,slope,v.swell,footprint);
  let turbulence = detail(p*vec2f(2.9,4.3)-vec2f(frame.time*.64,0.));
  let breaking = v.swell+.48*dot(-v.slope,windAxis())+.36*(turbulence-.5);
  let crest = smoothstep(.88,1.05,breaking)*smoothstep(4.,12.,frame.wind);
  let foam = vec3f(1.,.96,.86)*(.63+.59*turbulence);
  color = mix(color,foam,crest*(1.-far));
  color = mix(color,distant(ray),far);
  if (ray.y > -.044 && ray.y < .29) {
    color = coast(ray,color,1./focal());
  }
  let opacity = smoothstep(.2,3.,-p.x)*(1.-smoothstep(-1.,1.,ray.y*focal()));
  return vec4f(color+(hash(v.position.xy)-.5)/255.,opacity);
}
`;
