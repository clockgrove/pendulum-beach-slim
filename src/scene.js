export const scene = /* wgsl */ `
struct Frame {
  size: vec2f, time: f32, seed: f32,
  yaw: f32, pitch: f32, eye: f32, along: f32,
}
@group(0) @binding(0) var<uniform> frame: Frame;

@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let xy = array(vec2f(-1,-1), vec2f(3,-1), vec2f(-1,3));
  return vec4f(xy[i], 0, 1);
}

fn hash(p: vec2f) -> f32 {
  var q = fract(p.xyx * vec3f(.1031,.1030,.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2f(1,0)),w.x),
             mix(hash(i+vec2f(0,1)),hash(i+1.),w.x),w.y);
}

fn detail(p: vec2f) -> f32 {
  return noise(p)*.54 + noise(p*2.13+13.)*.27 +
         noise(p*4.71)*.13 + noise(p*10.4)*.06;
}

const gold = vec3f(1.,.635,.282);
const sun = vec3f(-.228,.072,.971);
const ink = vec3f(.115,.167,.187);

fn sky(ray: vec3f, pixel: f32) -> vec3f {
  let y = max(0.,ray.y);
  let d = distance(ray,normalize(sun));
  let halo = exp(-3.8*d);
  let blue = mix(vec3f(.485,.63,.72), vec3f(.155,.355,.54),sqrt(y));
  let mist = mix(vec3f(.61,.553,.546),vec3f(1.,.653,.49),exp(-1.8*d));
  var color = mix(mist,blue,1.-exp(-4.2*y));
  color += vec3f(.41,.31,.16)*halo;
  color += vec3f(.5,.32,.10)*exp(-19.*d);

  // Thin wind-stretched high cloud, fading out through the marine layer.
  let uv = ray.xz / max(.06,y);
  let cloud = detail(uv*vec2f(.55,1.6)+frame.seed);
  let veil = smoothstep(.47,.84,cloud)*smoothstep(.055,.27,y);
  color = mix(color,vec3f(1.,.91,.82),veil*.22);
  let disk = 1.-smoothstep(.008-pixel,.008+pixel,d);
  return mix(color,vec3f(1.,1.,.965),disk);
}

// Three overlapping ridges. Use horizontal directions to keep them continuous
// across a full turn and separate distant folds with atmospheric perspective.
fn coast(ray: vec3f, background: vec3f, pixel: f32) -> vec3f {
  let az = normalize(ray.xz + vec2f(.00001));
  var color = background;
  for (var i=0; i<3; i++) {
    let k = f32(i);
    let p = az*(6.+k*2.) + 43.*k + frame.seed;
    let ridge = detail(p);
    let rise = smoothstep(-.2+.15*k,.45+.2*k,az.x);
    let top = -.012+rise*(.04+ridge*.19) + ridge*.023 - k*.003;
    let foot = -.002-.008*k-.015*rise;
    let mask = smoothstep(foot-pixel,foot+pixel,ray.y) *
      (1.-smoothstep(top-pixel,top+pixel,ray.y)) *
      smoothstep(-.28+.15*k,-.11+.15*k,az.x);
    let fold = detail(p*3.+vec2f(ray.y*17.,ray.y*4.));
    let hills = mix(vec3f(.63,.484,.438),vec3f(.217,.175,.174),k*.5);
    let shade = (fold-.48)*(.08+.17*k)+.07*exp(-80.*abs(ray.y-foot));
    color = mix(color,hills+shade*vec3f(1.,.78,.62),mask);
  }
  return color;
}

fn sand(p: vec2f, wet: f32, reflected: vec3f, footprint: f32) -> vec3f {
  let mottle = detail(p*vec2f(.8,.3));
  let striae = noise(p*vec2f(11.,1.5));
  let ripple = sin(p.y*51.+p.x*13.+6.*noise(p*1.2));
  let relief = ripple * (1.-smoothstep(.015,.07,footprint));
  let grains = (hash(floor(p*515.))-.5) * (1.-smoothstep(.003,.02,footprint));
  let dry = vec3f(.69,.522,.367) * (.74+.32*mottle+.1*relief);
  let dark = vec3f(.365,.26,.205) * (.8+.22*mottle+.12*striae);
  let ground = mix(dry,dark,wet) + grains*.13;
  let gloss = wet*wet*(.18+.4*mottle+.08*striae);
  return mix(ground,reflected,gloss);
}

fn water(p: vec2f, ray: vec3f, footprint: f32) -> vec3f {
  let t = frame.time;
  let wind = vec2f(.37,.13)*t;
  let swell = noise(p*.7-wind);
  let chop = p * vec2f(2.,4.5) + 2.4*swell;
  var slope = vec2f(0.);
  var freq = 1.;
  for (var i=0; i<4; i++) {
    // Average away facets smaller than a pixel instead of sampling them at
    // unrelated phases from one frame to the next.
    let weight = (1.-smoothstep(.055,.38,footprint*freq))/sqrt(freq);
    let q = chop*freq - wind*sqrt(freq)*1.6;
    slope += weight * (vec2f(noise(q),noise(q+17.))-.5);
    freq *= 2.23;
  }
  let facing = clamp(.45+.71*slope.y+.27*(swell-.5),0.,1.);
  let deep = mix(ink,vec3f(.19,.35,.36),smoothstep(.04,.45,-ray.y));
  let skyLight = mix(vec3f(.68,.54,.48),vec3f(.424,.56,.645),-ray.y);
  var sea = mix(deep,skyLight,facing*facing);
  let across = length(normalize(ray.xz+vec2f(.00001))-normalize(sun.xz));
  let width = .035-.17*ray.y;
  let lane = exp(-pow(across/width,2.));
  let alignment = vec2f(across,(-ray.y-sun.y)*.45) + slope*vec2f(.18,.31);
  let sparkle = exp(-dot(alignment,alignment)*2100.);
  sea += gold*(lane*(.16+facing*.48)+sparkle*2.3);
  return mix(sea,vec3f(.367,.336,.29)+gold*lane*.28,smoothstep(.16,1.8,footprint));
}

fn shore(ray: vec3f, pixel: f32) -> vec3f {
  let t = frame.time;
  let distanceToPlane = frame.eye/max(-ray.y,.0001);
  let footprint = distanceToPlane*pixel;
  let origin = vec2f(.38,frame.along+frame.seed*7.31);
  let p = origin + ray.xz*distanceToPlane;
  let beach = origin + ray.xz*frame.eye/max(.001,-ray.y+.055*max(0.,ray.x));
  let grain = detail(beach*vec2f(.7,.36));
  let wet = 1.-smoothstep(.65,4.7,beach.x+1.4*(grain-.5));
  let reflection = sky(vec3f(ray.x,-ray.y,ray.z),.018);
  let ground = sand(beach,wet,reflection,footprint);

  let edge = .62*sin(t*.91+.34*sin(p.y*1.3)) + .53*(noise(p*.5)-.5)
           + .23*(detail(p*3.)-.5);
  let depth = edge-p.x;
  let aa = max(.009,footprint*1.5);
  let sea = water(p,ray,footprint);
  let sheet = mix(ground*.63+reflection*.29, sea, smoothstep(.0,2.3,depth));
  var color = mix(ground,sheet,smoothstep(-aa,aa,depth));

  // Broken wave crests run obliquely into the thin leading edge.
  let turbulence = detail(p*vec2f(1.65,1.)-vec2f(t*.28,0.));
  let phase = p.x*.97-t*1.12 + .14*p.y + 2.5*turbulence;
  let breaker = smoothstep(.73,1.,cos(phase)) * smoothstep(1.,4.,depth)
              * (1.-smoothstep(8.,18.,depth));
  let lace = detail(p*vec2f(22.,15.)-vec2f(t*.57,t*.14));
  let foam = smoothstep(.47,.69,lace+.65*(turbulence-.43));
  let rim = 1.-smoothstep(.018,.078+aa,abs(depth));
  let trail = exp(-abs(depth)*2.9)*smoothstep(-aa,aa,depth);
  let bubbles = max(rim*.82,foam*trail+breaker*(.22+.76*foam));
  color = mix(color,vec3f(.96,.87,.754)*(.73+lace*.34),
              min(1.,bubbles)*(1.-smoothstep(.07,.59,footprint)));
  return color;
}

@fragment fn fragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let focal = min(frame.size.y*.97, frame.size.x*1.42);
  let s = (position.xy-frame.size*.5)*vec2f(1,-1)/focal;
  let a = frame.yaw;
  let b = frame.pitch;
  let forward = vec3f(sin(a)*cos(b),sin(b),cos(a)*cos(b));
  let right = vec3f(cos(a),0,-sin(a));
  let ray = normalize(forward+s.x*right+s.y*cross(forward,right));
  let pixel = 1./focal;
  var color = sky(ray,pixel);
  if (ray.y < pixel) {
    color = mix(shore(ray,pixel),color,smoothstep(-pixel,pixel,ray.y));
  }
  if (ray.y > -.044 && ray.y < .29) {
    color = coast(ray,color,pixel);
  }
  // Stable sub-code-value dither for smooth gradients in an 8-bit target.
  return vec4f(color+(hash(position.xy)-.5)/255.,1.);
}
`;
