// Wind travels towards +x (the beach) at zero degrees. The presets only
// change the observer, light and wind, never the surface implementation.
// yaw, pitch, height, cross-shore position, focal scale, sun bearing, light, wind, cloud cover
const cameras = {
  beach: [0, -.09, 1.65, .38, .97, -.231, 0, 6],
  sea: [-1.54, -.145, 2.8, -90, 1.15, -1.77, 0, 6],
  glitter: [-1.57, -.092, 2, -90, 1.85, -1.57, 1, 5, "scattered"],
  swell: [-1.57, -.12, 4.34, -90, 2.55, -1.82, 2, 10],
  storm: [-1.57, -.025, 4.075, -90, 1.62, -2, 3, 17, "overcast"],
};

export const cloudModes = ["clear", "scattered", "overcast"];

export function conditions(params, preset = {}) {
  const name = params.get("view");
  const [yaw, pitch, height, x, zoom, sun, light, speed, sky = "clear"] =
    Object.hasOwn(cameras, name) ? cameras[name] : cameras.beach;
  const number = (key, fallback) => {
    const value = Number(params.get(key) ?? fallback);
    return Number.isFinite(value) ? value : fallback;
  };
  const wind = Math.min(25, Math.max(0, number("wind", preset.wind ?? speed)));
  const angle = number("direction", 8) % 360 * Math.PI / 180;
  const heightFraction = Math.min(1, Math.max(0, number("sun", preset.heightFraction ?? 1)));
  const cover = params.get("clouds");
  const clouds = cloudModes.includes(cover) ? cover : preset.clouds ?? sky;
  return { yaw, pitch, height, x, zoom, sun, light, wind, angle, heightFraction, clouds };
}

export function grid(width, height) {
  // Each instance is one ring of a triangle strip, outside in. A low eye
  // can still see a crest above the horizon, even behind the initial view.
  const scale = Math.min(1, Math.max(.15, Math.max(width, height) / 1920));
  return [Math.round(960 * scale), Math.round(450 * scale)];
}

// The long modes that carry energy across the offshore face of the swash
// grid. Keep their phase, spectrum and seed translation common to both seas.
const swellCount = 6;
const waveNumber = .208, spacing = .397, phaseOffset = 1.713;
export function incomingModes({ wind, angle }) {
  const strength = Math.sqrt(wind / 10);
  const energy = .09 + .91 * strength;
  return Array.from({ length: swellCount }, (_, j) => {
    const k = waveNumber * 2 ** (spacing * j) * (1.14 - .26 * strength);
    const spread = Math.sin(2.31 * j + .5) * (.18 + .039 * j);
    const bearing = Math.atan(spread) - angle;
    return {
      kx: k * Math.cos(bearing), kz: k * Math.sin(bearing),
      phase: j * j * phaseOffset, omega: Math.sqrt(9.81 * k),
      amplitude: energy * (.034 + .052 * Math.exp(-.19 * (j - 2) ** 2)) / k,
    };
  });
}

export const ocean = /* wgsl */ `
struct Surface {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) slope: vec2f,
  @location(2) swell: f32,
  @location(3) shoal: vec2f,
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
// build and disperse without translating or repeating a foamGroup of ocean.
fn waves(p: vec2f, radius: f32) -> vec4f {
  let wind = windAxis();
  let side = vec2f(-wind.y,wind.x);
  var h = 0.;
  var slope = vec2f(0.);
  var swell = 0.;
  let energy = .09 + .91*intensity();
  for (var i=0; i<15; i++) {
    let j = f32(i);
    let k = ${waveNumber} * exp2(${spacing}*j) * (1.14-.26*intensity());
    let spread = sin(2.31*j+.5)*(.18+.039*j);
    let dir = normalize(wind+spread*side);
    // Remove modes before the radial tessellation undersamples them.
    let keep = 1.-smoothstep(.72,2.7,k*radius*8.6/frame.rings);
    let a = energy*keep*(.034+.052*exp(-.19*(j-2.)*(j-2.)))/k;
    let phase = dot(dir,p)*k - frame.time*sqrt(9.81*k) + j*j*${phaseOffset};
    let c = cos(phase);
    let dh = a*(c+.22*(c*c-.5));
    h += dh;
    slope -= dir*(a*k*sin(phase)*(1.+.44*c));
    if (i<${swellCount}) { swell += dh; }
  }
  return vec4f(h,slope,swell);
}

// Spray and mesh vertices must agree on the height of the crest,
// including the transition into the shallow-water grid.
fn seaSurface(delta: vec2f, radius: f32) -> Surface {
  let p = origin()+delta;
  let far = 1.-smoothstep(34.,90.,radius/frame.eye);
  // Ease displacement immediately around a crouching observer so
  // the near edge cannot fold through the eye.
  let near = mix(smoothstep(.12,2.4,radius),1.,smoothstep(.4,1.65,frame.eye));
  let lift = smoothstep(1.,10.,-p.x)*far*near;
  let group = noise(p*.23-windAxis()*.61*frame.time);
  var w = waves(p,radius)*lift*(1.+.18*(group-.5));
  let world = p-vec2f(0.,frame.seed*7.31);
  let localWeight = localWater(world);
  if (localWeight>0.) {
    let d = freeSurface(world);
    let surface = vec4f(d.x*near,d.yz,d.w*.31);
    w = mix(w,surface,localWeight);
  }
  // On the outer sand bar the crest steepens, outruns its foot and
  // spills in sections along the wavefront.
  let bar = smoothstep(7.,13.,-p.x)*(1.-smoothstep(22.,33.,-p.x));
  let shoal = bar*smoothstep(6.,9.,frame.wind)*(1.-.78*smoothstep(10.,17.,frame.wind))*far*near;
  let phase = p.x*.42-1.57*frame.time+.13*sin(.67*p.y)+.11*sin(p.y*1.86);
  let crown = pow(.5+.5*cos(phase+1.54),4.);
  let height = shoal*(1.38*crown-.14);
  let face = smoothstep(-.1,.48,-sin(phase+1.54));
  let front = shoal*smoothstep(.02,.64,crown);
  var v: Surface;
  v.shoal = vec2f(front,face);
  let trough = min(0.,bedSlope*p.x*.8);
  let level = max(trough,w.x*(1.-.82*shoal)+height);
  v.offset = vec3f(delta.x,level-frame.eye,delta.y);
  v.slope = w.yz;
  v.swell = w.w;
  return v;
}

@vertex fn seaVertex(@builtin(vertex_index) index: u32,
                     @builtin(instance_index) ring: u32) -> Surface {
  let n = f32(ring + index%2u);
  let bearing = 6.2831853*fract(f32(index/2u)/frame.sectors);
  let radial = .12*exp(8.6*(1.-n/frame.rings));
  let radius = select(select(radial,0.,n==frame.rings),50000.,n==0.);
  let delta = radius*vec2f(sin(bearing),cos(bearing));
  var v = seaSurface(delta,radius);
  let basis = camera();
  let local = v.offset * basis;
  let xy = local.xy*2.*focal()/frame.size;
  v.position = vec4f(xy,nearPlane,local.z);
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
  var freq = 2.73;
  let drift = frame.time*vec2f(.86,.13);
  let bend = noise(q*1.7-drift*.84);
  let modulation = .5+noise(q*vec2f(.51,.72)-drift*.63);
  for (var i=0; i<6; i++) {
    let weight = 1.-smoothstep(.33,1.45,footprint*freq);
    let st = (q+vec2f(.24,-.27)*q.yx)*freq*vec2f(1.,.56)+2.8*bend-drift*sqrt(freq);
    slope += weight*gradient(st+f32(i)*27.);
    freq *= 2.17;
  }
  return basis*(slope*vec2f(.142,.097))*modulation*(.09+.91*intensity());
}

// Warm light scattered around the low sun reaches both the shore
// sheet and the displaced waves, even between direct glints.
fn sunsetTint(backlit: f32, elevation: f32) -> vec3f {
  let sunset = backlit*(1.-smoothstep(.07,.35,elevation));
  return mix(vec3f(1.),vec3f(1.12,.95,.7),sunset);
}

fn lighting(ray: vec3f, slope: vec2f, swell: f32, footprint: f32) -> vec3f {
  let n = normalize(vec3f(-slope.x,1.,-slope.y));
  let light = sunlight();
  let facing = clamp(dot(n,-ray),0.,1.);
  let reflected = reflect(ray,n);
  let fresnel = .035+.965*pow(1.-facing,5.);
  let backlit = pow(max(0.,dot(normalize(ray.xz+vec2f(.00001)),normalize(light.xz))),4.);
  let steep = smoothstep(.05,.48,facing+ray.y);
  let through = steep*backlit*smoothstep(-.33,1.1,swell);
  let sky = smoothstep(-.11,.22,reflected.y);
  let bright = pow(max(0.,1.-abs(reflected.y-.14)),5.);
  var deep = vec3f(.006,.083,.115)+vec3f(.047,.42,.2)*through;
  var ambient = mix(vec3f(.117,.181,.218),vec3f(.553,.663,.769),sky);
  ambient += vec3f(.29,.138,.045)*backlit*bright;
  ambient *= sunsetTint(backlit,light.y);
  if (frame.light==1.) {
    deep = vec3f(.071,.06,.069)+vec3f(.18,.21,.046)*through;
    ambient = mix(vec3f(.038,.03,.046),vec3f(.204,.167,.15),sky);
    ambient += vec3f(.066,.035,.012)*bright*backlit;
  }
  if (frame.light==2.) {
    deep = vec3f(.083,.11,.047)+vec3f(.36,.38,.14)*through;
    ambient = mix(vec3f(.18,.197,.18),vec3f(1.17,1.103,1.015),sky);
    ambient += .103*bright*backlit;
  }
  if (grey()>0. && frame.light==3.) {
    deep = vec3f(.175,.295,.256);
    ambient = mix(vec3f(.26,.334,.34),vec3f(.715,.73,.74),sky);
  } else if (grey()>0.) {
    deep = vec3f(.038,.113,.092);
    ambient = mix(vec3f(.13,.185,.205),vec3f(.81,.835,.896),sky);
  }
  var color = mix(deep,ambient,sqrt(fresnel));
  // Unresolved facet slopes broaden the half-vector lobe. The angular
  // spread of a reflected sun increases with elevation of the viewer.
  let halfVector = light-ray;
  let mismatch = halfVector.xz/max(.0001,halfVector.y)+slope;
  let variance = .0008+(.0004+.002*intensity())*smoothstep(.001,.15,footprint);
  let glint = exp(-.5*dot(mismatch,mismatch)/variance);
  let sparkle = .032*glint/(variance+.0018);
  let amber = vec3f(1.,.59,.19);
  color += beam()*(1.-exp(-sparkle*amber*vec3f(1.,.67,.3)));
  return color;
}

fn breakStrength(swell: f32, slope: vec2f, curl: f32, turbulence: f32, group: f32) -> f32 {
  return swell+.32*dot(-slope,windAxis())+
    .54*(curl-.5)+.29*(turbulence-.5)+.76*(group-.5);
}

fn whitecap(strength: f32) -> f32 {
  return smoothstep(1.157,1.37,strength+.61*smoothstep(10.,17.,frame.wind))*smoothstep(7.,14.,frame.wind);
}

@fragment fn seaFragment(v: Surface) -> @location(0) vec4f {
  let ray = normalize(v.offset);
  let p = origin()+v.offset.xz;
  if (p.x>-.2) { discard; }
  let distance = length(v.offset);
  let footprint = distance/focal()/sqrt(max(.015,abs(ray.y)));
  let far = smoothstep(22.,90.,distance/frame.eye);
  let haze = smoothstep(15.,60.,distance/frame.eye);
  // Short cross-waves still resolve across the view after their
  // down-range projection is subpixel. Blend out before the horizon.
  let grain = gradient(p*vec2f(2.1,5.7)-frame.time*windAxis());
  let crossChop = grain*.155*intensity()*smoothstep(.025,.18,footprint)*(1.-haze);
  let capillary = gradient(p*vec2f(7.1,13.2)-frame.time*windAxis()*2.3);
  let fine = capillary*.105*intensity()*(1.-smoothstep(.06,.22,footprint));
  let slope = v.slope+(ripples(p,footprint)+crossChop+fine)*(1.-far);
  var color = lighting(ray,slope,v.swell,footprint);
  let drift = windAxis()*frame.time;
  let flow = p-drift*1.7;
  let curl = detail(flow*1.9);
  let turbulence = detail(flow*vec2f(5.9,8.3)+curl*4.);
  let white = smoothstep(.39,.7,turbulence);
  let rise = dot(v.slope,ray.xz);
  let thin = smoothstep(.68,1.1,v.swell);
  let transmission = smoothstep(-.11,.114,rise+.103*thin)*smoothstep(-.21,.36,v.swell)
    *smoothstep(.081,.168,-ray.y);
  if (frame.light==2.) {
    // Warm backlight penetrates the thinning lip. The thicker water
    // below absorbs the red, with the least sky on the steepest face.
    let thickness = smoothstep(.24,1.24,v.swell);
    let body = mix(vec3f(.231,.256,.125),vec3f(.38,.443,.139),thickness);
    color = mix(color,body*(.47+.76*curl+.19*white),transmission*.978);
  }
  let foamGroup = detail(flow*.39);
  let breaking = breakStrength(v.swell,v.slope,curl,turbulence,foamGroup);
  let crest = whitecap(breaking);
  let bubbles = noise(flow*32.+3.*turbulence);
  let foamLight = .53+.24*white+.16*bubbles+.26*curl+.12*foamGroup;
  let foam = vec3f(1.,.985,.924)*foamLight;
  let froth = smoothstep(.36,1.,breaking)*smoothstep(11.,17.,frame.wind);
  let caps = max(froth*white*.78,crest);
  // Wind tears long, narrow rafts off whitecaps in the shallows.
  let strongWind = smoothstep(12.,18.,frame.wind);
  let gale = strongWind*smoothstep(2.,7.,-p.x)*
    (1.-smoothstep(30.,60.,-p.x));
  if (gale>0.) {
    let line = flow*vec2f(1.95,.29)+.04*curl;
    let ribbons = .68*noise(line)+.32*noise(line*2.13+13.);
    let torn = (curl-.5)*.16+(turbulence-.5)*.06;
    let streak = smoothstep(.696,.825,ribbons+.13*(foamGroup-.5)+torn);
    let broken = max(streak,crest*.32);
    color = mix(color+vec3f(.032,.022,.014)*gale,foam,broken*gale);
  }
  color = mix(color,foam,caps*(1.-far)*(1.-.93*gale));
  let waterXZ = p-vec2f(0.,frame.seed*7.31);
  let shoal = localWater(waterXZ);
  var waterCover = 1.;
  if (shoal>0.) {
    let d = water(waterXZ);
    waterCover = mix(1.,smoothstep(.0001,.003,d.x),shoal);
    let amount = surfaceFoam(waterXZ).x;
    let air = max(d.w,amount*mix(.76,.26,smoothstep(.045,.14,d.x)));
    let foamCover = smoothstep(.08,.58,air)*
      smoothstep(.18,.64,lace(waterXZ,d.yz,amount,footprint)+.21*air);
    color = mix(color,vec3f(1.,.917,.81)*foamLight,foamCover*shoal);
  }
  color = mix(color,distant(ray),mix(.46*haze,1.,far));
  let wall = v.shoal.x*(1.-gale);
  if (wall>0.) {
    let steepness = smoothstep(.05,.66,wall+.16*(curl-.5));
    let spill = detail(vec2f(p.y*.18,p.x*.075-frame.time*.11));
    let cascade = 1.-smoothstep(.405,.535,spill+.14*(turbulence-.5)-.1*(wall-.5));
    let face = vec3f(.012,.235,.15)*(.64+.66*curl+.21*white);
    let lip = mix(face,foam*vec3f(.97,1.,1.06),cascade);
    color = mix(color,lip,steepness*(.92+.08*v.shoal.y));
  }
  let eye = vec3f(frame.x,frame.eye,frame.along);
  let world = eye+v.offset;
  color = surfaceLight(color)*cloudLight(world);
  if (frame.eye>cloudBase) {
    // At altitude unresolved wavelets merge into a softly reflecting surface.
    let marine = smoothstep(68.,220.,frame.eye);
    let mist = exp(-5.*abs(ray.y));
    let water = vec3f(.472,.476,.5)+vec3f(.23,.37,.5)*mist+.048*(foamGroup-.5);
    // Extinction erases distant shadow detail before the projected
    // cloud pattern becomes smaller than a pixel.
    let visibility = smoothstep(.055,.34,-ray.y);
    let shadowed = water*mix(vec3f(1.),vec3f(.77,.883,.969),cover(world));
    let aerial = mix(vec3f(.683,.76,.806),shadowed,visibility);
    color = vapour(mix(color,surfaceLight(aerial),marine),eye,ray);
  }
  if (ray.y > -.044 && ray.y < .29) {
    color = coast(ray,color,1./focal());
  }
  // At grazing incidence waves obscure the bed sooner. Wind-driven
  // breakers entrain air and carry the opaque surf closer to shore.
  let offshore = mix(3.,9.,smoothstep(.08,.58,-ray.y));
  let wash = mix(vec2f(.2*offshore,offshore),vec2f(.2,1.8),strongWind);
  let opacity = smoothstep(wash.x,wash.y,-p.x)*(1.-far*smoothstep(-1.,1.,ray.y*focal()));
  return vec4f(color*frame.exposure+(hash(v.position.xy)-.5)/255.,opacity*waterCover);
}
`;
