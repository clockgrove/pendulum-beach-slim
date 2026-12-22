import { bedShader } from "./terrain.js";
import { ground } from "./ground.js";
import { stone } from "./stone.js";
import { scatter } from "./scatter.js";
import { atmosphere } from "./weather.js";
import { water } from "./water.js";
import { ocean } from "./sea.js";

export const depthFormat = "depth32float";

export function createDepthTarget(device, width, height) {
  const texture = device.createTexture({
    size: [width, height], format: depthFormat, usage: GPUTextureUsage.RENDER_ATTACHMENT,
  });
  return {
    texture,
    attachment: {
      view: texture.createView(), depthClearValue: 0,
      depthLoadOp: "clear", depthStoreOp: "discard",
    },
  };
}

export const frameBytes = 28 * Float32Array.BYTES_PER_ELEMENT;

export const scene = /* wgsl */ `
struct Frame {
  size: vec2f, time: f32, skySeed: f32,
  yaw: f32, pitch: f32, eye: f32, along: f32,
  x: f32, zoom: f32, sun: f32, light: f32,
  wind: f32, angle: f32, sectors: f32, rings: f32,
  across: f32, seed: f32, day: f32, count: f32,
  studySun: vec3f, exposure: f32,
  sunHeight: f32, clouds: f32, travel: f32, pad: f32,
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
// Reversed depth is nearPlane / forward distance for both draws.
const nearPlane = .01;
var<private> sun: vec3f;

fn sunlight() -> vec3f {
  if (frame.studySun.y > 0.) {
    return normalize(vec3f(frame.studySun.x,mix(.017,frame.studySun.y,frame.sunHeight),frame.studySun.z));
  }
  let elevation = select(.072,.087,frame.light==1.);
  return normalize(vec3f(sin(frame.sun),mix(.017,elevation,frame.sunHeight),cos(frame.sun)));
}

fn focal() -> f32 {
  if (frame.studySun.y > 0.) {
    return min(frame.size.y*frame.zoom, frame.size.x*1.42);
  }
  return min(frame.size.y*.97,frame.size.x*1.42)*frame.zoom/.97;
}

fn camera() -> mat3x3f {
  let a = frame.yaw;
  let b = frame.pitch;
  let forward = vec3f(sin(a)*cos(b),sin(b),cos(a)*cos(b));
  let right = vec3f(cos(a),0,-sin(a));
  return mat3x3f(right,cross(forward,right),forward);
}

${atmosphere}

fn skyAt(o: vec3f, ray: vec3f, pixel: f32) -> vec3f {
  let y = max(0.,ray.y);
  let d = distance(ray,sunlight());
  let halo = exp(-3.8*d);
  let blue = mix(vec3f(.485,.63,.72), vec3f(.155,.355,.54),sqrt(y));
  let mist = mix(vec3f(.61,.553,.546),vec3f(1.,.653,.49),exp(-1.8*d));
  var color = mix(mist,blue,1.-exp(-4.2*y));
  color += vec3f(.34,.236,.144)*halo;
  color += vec3f(.43,.331,.215)*exp(-21.*d);
  color = min(color,.86+.14*(1.-exp(-max(color-.86,vec3f(0.))*7.15)));
  color = mix(color,vec3f(1.,.963,.776),.56*exp(-45.*d));

  if (frame.light==0.) {
    // Thin high veil fading out through the marine layer.
    let uv = ray.xz / max(.06,y);
    let cloud = detail(uv*vec2f(.55,1.6)+frame.skySeed);
    let veil = smoothstep(.47,.84,cloud)*smoothstep(.055,.27,y);
    color = mix(color,vec3f(1.,.91,.82),veil*.22);
  }
  if (frame.light==1.) {
    color = vec3f(.87,.44,.205)+vec3f(.37,.33,.13)*exp(-4.*d);
    color += vec3f(1.,.77,.43)*exp(-30.*d);
  }
  if (frame.light==2.) {
    color = vec3f(.94,.84,.64)+.32*exp(-2.*d)+.25*y;
  }
  color = mix(color,evening(ray,d),dusk());
  let disk = 1.-smoothstep(.008-pixel,.008+pixel,d);
  color = mix(color,vec3f(1.,1.,.965),disk);
  if (grey()>0.) {
    let diffuse = mix(vec3f(.765,.778,.826),vec3f(.84,.856,.917),sqrt(y));
    let squall = vec3f(.198,.232,.282)+smoothstep(.07,.35,y)*.29;
    color = select(diffuse,squall,frame.light==3.)*(1.-.48*dusk());
  }
  return vapour(color,o,ray);
}

// Three overlapping ridges. Use horizontal directions to keep them continuous
// across a full turn and separate distant folds with atmospheric perspective.
fn coast(ray: vec3f, background: vec3f, pixel: f32) -> vec3f {
  let az = normalize(ray.xz + vec2f(.00001));
  var color = background;
  for (var i=0; i<3; i++) {
    let k = f32(i);
    let p = az*(6.+k*2.) + 43.*k + frame.skySeed;
    let ridge = detail(p) + .047*(detail(p*15.)-.5) +
      .012*(noise(p*123.)-.5);
    let rise = smoothstep(-.2+.15*k,.45+.2*k,az.x);
    let top = -.012+rise*(.04+ridge*.19) + ridge*.023 - k*.003;
    let foot = -.002-.008*k-.015*rise + .005*(detail(p*3.)-.5);
    let mask = smoothstep(foot-pixel,foot+pixel,ray.y) *
      (1.-smoothstep(top-pixel,top+pixel,ray.y)) *
      smoothstep(-.28+.15*k,-.11+.15*k,az.x);
    let uv = vec2f(az.x*10.+az.y*4.,ray.y*9.)+k*31.;
    let rock = detail(uv*15.);
    let fold = detail(uv*vec2f(2.,.83)+.29*rock+vec2f(uv.y*.8,0.));
    let hills = mix(vec3f(.61,.46,.43),vec3f(.19,.156,.166),k*.5);
    let shade = (.62*fold+.38*rock-.47)*(.14+.16*k)
               +.078*exp(-60.*abs(ray.y-foot));
    let rim = smoothstep(.55,.77,fold+.23*(rock-.4));
    let ridgeColor = hills+shade*vec3f(1.,.72,.49)+rim*gold*.084*k*beam();
    let range = 740.-k*270.;
    let point = vec3f(frame.x,frame.eye,frame.along)+ray*range;
    let light = mix(vec3f(1.),cloudLight(point),.18+.16*k);
    color = mix(color,surfaceLight(ridgeColor)*light+grey()*.12,mask);
  }
  return color;
}

${bedShader}
${ground}
${stone}
${scatter}

fn distant(ray: vec3f) -> vec3f {
  let across = length(normalize(ray.xz+vec2f(.00001))-normalize(sunlight().xz));
  let width = .009+.022*sqrt(frame.wind/10.);
  // Angular variation survives distance filtering but is stationary at
  // the horizon. Evaluate it in view-independent directions.
  let az = normalize(ray.xz+vec2f(.00001));
  let band = .56*noise(az*(298.+ray.y*1376.))+
    .44*noise(az*(571.-ray.y*2033.))-.5;
  let distanceTexture = band*.226*smoothstep(.0,.017,-ray.y);
  let path = exp(-.5*pow(across/width,2.))*(.76+1.48*band);
  if (grey()>0.) {
    return select(vec3f(.455,.495,.544),vec3f(.26,.316,.36),frame.light==3.)+distanceTexture;
  }
  if (frame.light==1.) { return vec3f(.16,.12,.11)+gold*path*.89+distanceTexture; }
  if (frame.light==2.) { return vec3f(.78,.728,.622)+gold*path*.21+distanceTexture; }
  return vec3f(.36,.41,.47)+gold*path*.81*beam()+distanceTexture;
}

${ocean}

// Water samples the sky along a reflected ray from the sheet.
var<private> waterOrigin: vec3f;

fn sky(ray: vec3f, pixel: f32) -> vec3f {
  return skyAt(waterOrigin,ray,pixel);
}

${water}

fn shore(o: vec3f, ray: vec3f, pixel: f32, dist: f32) -> vec3f {
  let t = frame.time;
  let beach = o.xz+ray.xz*dist;
  let seaDistance = o.y/max(.0001,-ray.y);
  let p = o.xz+ray.xz*seaDistance;
  if (p.x < -10.) { return surfaceLight(distant(ray))*cloudLight(vec3f(p.x,0.,p.y)); }
  let footprint = min(dist,seaDistance)*pixel;
  let spread = footprint/max(.04,-ray.y);
  let illumination = cloudLight(o+ray*min(dist,seaDistance));
  let edge = .62*sin(t*.91+.34*sin(p.y*1.3)) + .53*(noise(p*.5)-.5)
           + .23*(detail(p*3.)-.5);
  let runup = edge-select(p.x,beach.x,dist<seaDistance);
  let aa = max(.004,footprint*1.1);
  let dry = beach.x>1.6 || ray.y>=0.;
  var ground = vec3f(0.);
  if (dry || runup<aa) {
    let grain = detail(beach*vec2f(.7,.36));
    let wet = 1.-smoothstep(.65,3.8,beach.x+1.4*(grain-.5));
    let reflection = skyAt(o+ray*dist,vec3f(ray.x,-ray.y,ray.z),.018);
    let light = visibility(o+ray*min(dist,seaDistance),-1);
    ground = sand(beach,wet,reflection,spread,light,false);
    ground = scatter(o+ray*dist,ray,dist,dist*pixel,ground,light).rgb;
    if (dry || runup < -aa-.12) { return surfaceLight(ground)*illumination; }
  }
  // The run-up follows the beach slope until it joins still water.
  let height = mix(bed(p)+bedSlope*max(0.,runup),0.,smoothstep(.1,1.8,runup));
  let surface = o+ray*min(dist,seaDistance-height/max(.18,-ray.y));
  waterOrigin = surface;
  var sheet = shallow(surface,ray,spread);
  sheet = mix(sheet,distant(ray),max(smoothstep(7.,10.,-p.x),
    smoothstep(40.,120.,seaDistance/frame.eye)));
  var color = mix(ground,sheet,smoothstep(-aa,aa,runup));

  // Broken wave crests run obliquely into the thin leading edge.
  let turbulence = detail(p*vec2f(1.65,1.)-vec2f(t*.28,0.));
  let phase = p.x*.97-t*1.12 + .09*p.y + 3.6*turbulence + .64*sin(.37*p.y);
  let breaker = smoothstep(.73,1.,cos(phase)) * smoothstep(1.,4.,runup)
              * (1.-smoothstep(8.,18.,runup));
  let froth = p*vec2f(22.,15.) - vec2f(t*.57,t*.14);
  let lace = mix(detail(froth),.5,smoothstep(.006,.066,spread));
  let foam = smoothstep(.47,.69,lace+.65*(turbulence-.43));
  let lip = abs(runup+.055*(lace-.5));
  // Only thin the foam where a close view resolves the sheet.
  let wide = max(smoothstep(.65,1.4,min(dist,seaDistance)),smoothstep(.0008,.003,footprint));
  let rim = 1.-smoothstep(mix(.002,.008,wide),mix(.014,.046,wide)+aa,lip);
  let trail = exp(-abs(runup)*2.9)*smoothstep(-aa,aa,runup);
  let cover = mix(.65,1.,wide);
  let bubbles = max(rim*.82,foam*trail*cover+breaker*(.36+.62*foam));
  color = mix(color,vec3f(.96,.87,.754)*(.73+lace*.34),
              min(1.,bubbles)*(1.-smoothstep(.07,.59,footprint)));
  return surfaceLight(color)*illumination;
}

struct ShorePixel {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@fragment fn fragment(@builtin(position) position: vec4f) -> ShorePixel {
  sun = sunlight();
  let focal = focal();
  let s = (position.xy-frame.size*.5)*vec2f(1,-1)/focal;
  let basis = camera();
  let ray = normalize(basis*vec3f(s,1.));
  let pixel = 1./focal;
  let o = vec3f(frame.across,frame.eye,frame.along);
  let horizon = bedSlope*max(ray.x,0.);
  var color = vec3f(0.);
  if (ray.y>=horizon-pixel) { color = skyAt(o,ray,pixel); }
  let dist = sandDistance(o,ray);
  var solidDistance = dist;
  if (ray.y < horizon+pixel) {
    color = mix(shore(o,ray,pixel,dist),color,smoothstep(horizon-pixel,horizon+pixel,ray.y));
  }
  if (ray.y > -.044 && ray.y < .29) {
    color = coast(ray,color,pixel);
  }
  let hit = rockHit(o,ray,min(dist,42.));
  if (hit.y>=0.) {
    let q = o+hit.x*ray;
    if (q.y>-.19) {
      // A fading outcrop must also stop occluding the sea pass. Carry
      // its depth back towards the bed as it leaves the rock window.
      let fade = rockFade(rocks[u32(hit.y)].center);
      solidDistance = mix(hit.x,dist,smoothstep(0.,.72,fade));
      let rock = surfaceLight(rockColor(q,ray,i32(hit.y),hit.x*pixel))*cloudLight(q);
      // Absorb light through the shallow sheet down to the submerged foot.
      let transmittance = exp(14.*min(0.,q.y)/max(.2,-ray.y));
      color = mix(color,rock,(1.-fade)*transmittance);
    }
  }
  // Stable sub-code-value dither for smooth gradients in an 8-bit target.
  let depth = nearPlane/max(nearPlane,solidDistance*dot(ray,basis[2]));
  return ShorePixel(vec4f(color*frame.exposure+(hash(position.xy)-.5)/255.,1.),depth);
}
`;
