import { bedShader } from "./terrain.js";
import { ground } from "./ground.js";
import { stone } from "./stone.js";
import { scatter } from "./scatter.js";
import { surf } from "./surf.js";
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

export const scene = /* wgsl */ `
struct Frame {
  size: vec2f, time: f32, skySeed: f32,
  yaw: f32, pitch: f32, eye: f32, along: f32,
  x: f32, zoom: f32, sun: f32, light: f32,
  wind: f32, angle: f32, sectors: f32, rings: f32,
  across: f32, seed: f32, day: f32, count: f32,
  studySun: vec3f, exposure: f32,
  z0: f32, haze: f32,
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
  if (frame.studySun.y > 0.) { return normalize(frame.studySun); }
  let elevation = select(.072,.087,frame.light==1.);
  return normalize(vec3f(sin(frame.sun),elevation,cos(frame.sun)));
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

fn sky(ray: vec3f, pixel: f32) -> vec3f {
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

  // Thin wind-stretched high cloud, fading out through the marine layer.
  let uv = ray.xz / max(.06,y);
  let cloud = detail(uv*vec2f(.55,1.6)+frame.skySeed);
  let veil = smoothstep(.47,.84,cloud)*smoothstep(.055,.27,y);
  color = mix(color,vec3f(1.,.91,.82),veil*.22);
  // Warm low cloud seen through coastal haze, shared by direct and reflected rays.
  if (frame.haze>0.) {
    let layer = ray.xz / max(.035,y) + vec2f(.2,-.74);
    let wisps = detail(layer*vec2f(3.5,5.4)+frame.skySeed);
    let bank = detail(layer*vec2f(.76,1.22)+.36*wisps+frame.skySeed);
    let cover = smoothstep(.635,.702,.71*bank+.29*wisps)*smoothstep(.105,.245,y);
    let air = mix(vec3f(.96,.915,.826),vec3f(.395,.55,.69),smoothstep(.01,.34,y));
    let lit = vec3f(1.18,1.018,.765)*(.89+.19*wisps);
    color = mix(color,mix(air+.22*halo,lit,cover),frame.haze*.87);
    color += vec3f(.42,.31,.18)*exp(-6.*d)*frame.haze;
  }
  let disk = 1.-smoothstep(.008-pixel,.008+pixel,d);
  if (frame.light==1.) {
    let uvSun = vec2f(ray.z*5.,y*12.);
    let wisps = detail(uvSun*3.5+frame.skySeed);
    let clouds = .8*detail(uvSun+.32*wisps+frame.skySeed)+.2*wisps;
    let cover = smoothstep(.42,.58,clouds)*smoothstep(.042,.139,d);
    let sunset = vec3f(.87,.51,.23)+vec3f(.37,.33,.13)*exp(-4.*d);
    color = mix(sunset,vec3f(.12,.064,.051)+.16*clouds,cover);
    color += vec3f(1.,.77,.43)*exp(-30.*d);
  }
  if (frame.light==2.) {
    color = vec3f(.94,.84,.64)+.32*exp(-2.*d)+.25*y;
  }
  if (frame.light==3.) {
    let billow = detail(ray.xz*1.7/(y+.12)+frame.skySeed);
    return vec3f(.128,.162,.212)+.14*billow+smoothstep(.07,.35,y)*.58*billow;
  }
  return mix(color,vec3f(1.,1.,.965),disk);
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
    color = mix(color,hills+shade*vec3f(1.,.72,.49)+rim*gold*.084*k,mask);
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
  if (frame.light==1.) { return vec3f(.16,.12,.11)+gold*path*.89+distanceTexture; }
  if (frame.light==2.) { return vec3f(.78,.728,.622)+gold*path*.21+distanceTexture; }
  if (frame.light==3.) { return vec3f(.26,.316,.36)+distanceTexture; }
  return vec3f(.36,.41,.47)+gold*path*.81+distanceTexture;
}

${surf}
${ocean}
${water}

fn shore(o: vec3f, ray: vec3f, pixel: f32, dist: f32) -> vec3f {
  let beach = o.xz+ray.xz*dist;
  let seaDistance = o.y/max(.0001,-ray.y);
  let p = o.xz+ray.xz*seaDistance;
  if (p.x < -10.) { return distant(ray); }
  let footprint = min(dist,seaDistance)*pixel;
  let spread = footprint/max(.04,-ray.y);
  let q = mix(beach,p,smoothstep(.1,1.,-beach.x));
  let sample = water(q);
  let depth = sample.x;
  let local = localWater(q);
  let still = 1.-smoothstep(-.18,.04,q.x);
  let dry = beach.x>7. || ray.y>=0. || (depth<.0001 && (local==1. || still==0.));
  let grain = detail(beach*vec2f(.7,.36));
  let light = visibility(o+ray*min(dist,seaDistance),-1);
  // Under diffuse skies the wet grains lose their warm specular streak.
  let matte = vec3f(.58,.52,.484) + .085*(grain-.5) +
    .13*(noise(beach*610.)-.5) + .05*(detail(beach*39.)-.5);
  var ground = vec3f(0.);
  if (dry || depth<.012 || (local<1. && still<1.)) {
    let wet = sandMoisture(beach)*localWater(beach)*(1.-smoothstep(7.,7.2,beach.x));
    ground = sand(beach,wet,ray,spread,light,false);
    ground = scatter(o+ray*dist,ray,dist,dist*pixel,ground,light).rgb;
    if (dry) { return ground; }
  }

  // Follow the simulated surface over the sloping bed, easing back to
  // still water outside the moving grid.
  let height = freeSurface(q).x*local;
  let surface = o+ray*min(dist,seaDistance-height/max(.18,-ray.y));
  var sheet = shallow(surface,ray,spread);
  sheet = mix(sheet,distant(ray),max(smoothstep(7.,10.,-p.x),
    smoothstep(40.,120.,seaDistance/frame.eye)));
  let background = mix(ground,sheet,still);
  if (local==0.) { return background; }

  let undulation = gradient(q*vec2f(21.,9.) - frame.time*.37);
  let ripple = gradient(q*vec2f(176.,84.) + undulation*.75 - frame.time*.82);
  let diffuse = mix(matte*.93,vec3f(.338,.346,.322),smoothstep(.004,.052,depth))
    + .042*undulation.x + .053*ripple.y + .051*(detail(q*217.)-.5) + .082*(detail(q*4.)-.5);
  let film = mix(sheet,diffuse,frame.day*(1.-smoothstep(.067,.18,depth)));
  let washed = wash(q,sample,film,ground,spread,light);
  // Only thin the foam where a close view resolves the sheet.
  let wide = max(smoothstep(.65,1.4,min(dist,seaDistance)),smoothstep(.0008,.003,footprint));
  if (wide==1. || depth<.0001) { return mix(background,washed,local); }

  // Match wash's contact line so thinning the foam leaves the wet edge intact.
  let swirl = detail(q*vec2f(6.,4.)-frame.time*.23);
  let chop = detail(q*vec2f(19.,13.)+swirl*2.);
  let runup = depth-.004+.005*(swirl-.5)+.0022*(chop-.5)+.0006*(noise(q*970.)-.5);
  let aa = .00024+min(.004,spread*.08);
  let clear = mix(ground,film,smoothstep(-aa,aa,runup));
  // Convert horizontal rim widths to water depth on the sloping bed.
  let lip = abs(runup-.0013);
  let rim = 1.-smoothstep(mix(.002,.008,wide)*bedSlope,mix(.014,.046,wide)*bedSlope+aa,lip);
  let trail = smoothstep(.00082,.0016+aa,lip);
  let cover = mix(.65,1.,wide);
  let breaker = smoothstep(.1,.64,sample.w);
  let bubbles = max(breaker,max(rim,cover*mix(trail,1.,wide)));
  return mix(background,mix(clear,washed,bubbles),local);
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
  var color = sky(ray,pixel);
  let horizon = bedSlope*max(ray.x,0.);
  let o = vec3f(frame.across,frame.eye,frame.along);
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
      solidDistance = hit.x;
      var rock = rockColor(q,ray,i32(hit.y),hit.x*pixel);
      let runoff = water(q.xz);
      let flow = length(runoff.yz);
      let rivulet = detail(q.xz*vec2f(27.,19.) + q.y*4. + frame.time*1.8);
      let pouring = smoothstep(.001,.015,runoff.x)*smoothstep(.04,.66,flow)
        * localWater(q.xz);
      let sheen = mix(vec3f(.42,.45,.46),vec3f(.96,.87,.77),
        smoothstep(.4,.78,rivulet+.29*runoff.w));
      rock = mix(rock,sheen,pouring*(.18+.76*rivulet));
      // Absorb light through the shallow sheet down to the submerged foot.
      let transmittance = exp(14.*min(0.,q.y)/max(.2,-ray.y));
      color = mix(color,rock,(1.-rockFade(rocks[u32(hit.y)].center))*transmittance);
    }
  }
  // Stable sub-code-value dither for smooth gradients in an 8-bit target.
  let depth = nearPlane/max(nearPlane,solidDistance*dot(ray,basis[2]));
  return ShorePixel(vec4f(color*frame.exposure+(hash(position.xy)-.5)/255.,1.),depth);
}
`;
