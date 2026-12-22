// Metres in the terrain coordinate system. Intersect the same layer from
// the eye (clouds), a wet surface (reflection) or towards the sun (shade).
export const atmosphere = /* wgsl */ `
const cloudBase = 86.;

fn dusk() -> f32 { return 1.-frame.sunHeight; }
fn grey() -> f32 { return select(0.,1.,frame.clouds==2.); }
fn beam() -> f32 { return (1.-grey())*(1.-.72*dusk()); }

fn diffuseVisibility(light: f32) -> f32 {
  return mix(light,1.,max(frame.day*.64,1.-beam()));
}

fn cloudPoint(p: vec3f, dir: vec3f) -> vec2f {
  let distance = (cloudBase-p.y)/dir.y;
  // Broad banks leave a break around the low sun in the glitter study.
  // The viewing and shadow rays must sample the same scale.
  let scale = select(89.,200.,frame.light==1.);
  return (p.xz + distance*dir.xz - windAxis()*frame.travel)/scale + frame.skySeed;
}

fn density(uv: vec2f) -> f32 {
  let swirl = detail(uv*3.7);
  return detail(uv+.29*swirl)+.14*(swirl-.5);
}

fn cloudThreshold() -> f32 {
  return .47+.065*smoothstep(.15,.72,sunlight().y);
}

fn cover(p: vec3f) -> f32 {
  if (frame.clouds!=1. || p.y>=cloudBase) { return grey(); }
  let uv = cloudPoint(p,sunlight());
  return smoothstep(.024,.139,density(uv)-cloudThreshold());
}

fn cloudLight(p: vec3f) -> vec3f {
  let shadow = cover(p)*(1.-grey());
  return mix(vec3f(1.),vec3f(.55,.65,.78),shadow);
}

fn surfaceLight(c: vec3f) -> vec3f {
  let value = dot(c,vec3f(.25,.65,.1));
  let soft = mix(c,vec3f(value)*vec3f(.96,1.,1.06),.58*grey());
  return mix(soft, (.63*soft+.37*value)*vec3f(.5,.55,.64),dusk());
}

fn vapour(base: vec3f, origin: vec3f, ray: vec3f) -> vec3f {
  if (frame.clouds==0. || (cloudBase-origin.y)*ray.y<=0.) { return base; }
  let elevation = abs(ray.y);
  if (elevation<.013) { return base; }
  let uv = cloudPoint(origin,ray);
  let sun = sunlight();
  let alignment = saturate(dot(sun,ray));
  let haze = smoothstep(.015,select(.19,.105,frame.light==1.),elevation);
  let field = density(uv);
  let wisps = detail(uv*13.+field*4.);
  let thickness = field+.13*(wisps-.5)+.052*(noise(uv*61.)-.5);
  if (frame.clouds==2.) {
    let stratus = (thickness-.5)*.24+.042*alignment;
    return base + stratus*haze*(1.-.48*dusk());
  }
  let alpha = smoothstep(-.019,.09,thickness-cloudThreshold());
  let upwind = density(uv+.095*sun.xz);
  let edge = saturate(.44+(field-upwind)*3.6+(wisps-.5)*.72);
  let lining = pow(alignment,9.)*(1.-smoothstep(.48,.625,thickness));
  let warm = 1.-smoothstep(.1,.56,sun.y);
  let shade = mix(vec3f(.68,.706,.735),vec3f(.32,.296,.355),warm);
  let lit = mix(vec3f(1.,.998,.96),vec3f(1.,.695,.438),warm);
  let bounce = mix(shade,lit,edge*(1.-.48*warm));
  let backlit = select(bounce,bounce*vec3f(.52,.41,.35),frame.light==1.);
  let tint = backlit*mix(vec3f(1.),vec3f(.68,.57,.65),dusk());
  let distanceFade = mix(haze,smoothstep(.04,.45,elevation)*.93,step(cloudBase,origin.y));
  return mix(base,tint+lining*vec3f(.99,.69,.35),distanceFade*alpha);
}

fn evening(ray: vec3f, d: f32) -> vec3f {
  let y = max(0.,ray.y);
  let zenith = mix(vec3f(.412,.602,.677),vec3f(.21,.382,.49),smoothstep(.23,.81,y));
  let air = mix(vec3f(.28,.274,.31),zenith,1.-exp(-8.*y));
  let sunward = exp(-3.6*d);
  let glow = vec3f(.64,.235,.058)*sunward + vec3f(.36,.41,.183)*exp(-8.*d);
  return air + glow + vec3f(.23,.4,.257)*exp(-27.*d);
}

// Wind carries spray away from the seaward shoulder of each exposed rock.
// A depth-tested vertical section follows the expanding ballistic plume.
struct Spray {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) flow: vec2f,
  @location(2) anchor: vec3f,
}

// World-locked jittered samples. A patch grows only where the wave
// shader is breaking, then vanishes as that crest passes through.
@vertex fn crestVertex(@builtin(vertex_index) i: u32,
                       @builtin(instance_index) j: u32) -> Spray {
  let tile = floor(origin()/1.25)+vec2f(f32(j%64u),f32(j/64u))-32.;
  let seed = hash(tile);
  let p = (tile+vec2f(seed,hash(tile+39.)))*1.25;
  let r = distance(p,origin());
  let surface = seaSurface(p-origin(),r);
  let wind = windAxis();
  let flow = p-wind*frame.time*1.7;
  let curl = detail(flow*1.9);
  let turbulence = detail(flow*vec2f(5.9,8.3)+curl*4.);
  let strength = breakStrength(surface.swell,surface.slope,curl,turbulence,detail(flow*.39));
  let world = p-vec2f(0.,frame.seed*7.31);
  let bore = smoothstep(.12,.46,water(world).w);
  let crest = mix(whitecap(strength),bore,localWater(world));
  let gale = smoothstep(11.,19.,frame.wind);
  let gust = smoothstep(.36,.76,detail(flow*.88)+.44*(seed-.5));
  let power = crest*gust*gale*smoothstep(1.5,4.,-p.x)*(1.-smoothstep(26.,39.,r))*smoothstep(1.,4.,r);
  let uv = vec2f(f32(i%2u)*2.-1.,f32(i/2u));
  let lift = sqrt(power)*(.36+.73*seed);
  let drift = wind*((.036+.06*hash(tile-18.))*frame.wind*lift*uv.y);
  let basis = camera();
  let point = surface.offset + basis[0]*uv.x*lift*1.14 + vec3f(drift.x,uv.y*lift,drift.y);
  let local = point*basis;
  var v: Spray;
  v.position = vec4f(local.xy*2.*focal()/frame.size,nearPlane,local.z);
  v.uv = uv;
  v.flow = vec2f(power,seed);
  v.anchor = vec3f(world.x,surface.offset.y+frame.eye,world.y);
  return v;
}

@fragment fn crestFragment(v: Spray) -> @location(0) vec4f {
  let uv = v.uv;
  let q = uv*vec2f(4.,3.)+vec2f(v.flow.y*37.,-frame.time*6.);
  let billow = detail(q);
  let mist = detail(q*4.+billow*3.);
  let drops = noise(q*69.);
  let radius = length(vec2f(uv.x*(1.7-.9*uv.y),uv.y-.22));
  let body = .49-radius+.51*(billow-.5)+.46*(mist-.5)+.34*(drops-.5);
  let opacity = .57*v.flow.x*smoothstep(.0,.13,uv.y)*smoothstep(-.19,.14,body);
  let light = mix(vec3f(.73,.81,.95),vec3f(1.,.898,.73),beam());
  let color = light*(.79+.27*mist+.23*drops)*cloudLight(v.anchor);
  return vec4f(surfaceLight(color)*frame.exposure,opacity);
}

@vertex fn sprayVertex(@builtin(vertex_index) i: u32,
                       @builtin(instance_index) j: u32) -> Spray {
  let rock = rocks[j];
  let uv = vec2f(f32(i%2u)*2.-1., f32(i/2u));
  let wind = windAxis();
  let base = rock.center.xz-wind*rock.radius.xz*.83;
  let anchor = vec3f(base.x,0.,base.y);
  let impulse = smoothstep(11.,19.,frame.wind)*smoothstep(.45,2.,-base.x);
  let age = fract((frame.time-base.x*.22+base.y*.06)*.32);
  let reach = smoothstep(.08,.6,rock.height);
  let lift = 4.*age*(1.-age);
  // In the shallows the incoming water column limits the splash,
  // even when the outcrop stands well above the breaking wave.
  let radius = min(rock.height,clamp(-3.*bed(base),0.,1.));
  let size = impulse*reach*radius*(1.-rockFade(rock.center));
  let basis = camera();
  let drift = wind*uv.y*(age-.45)*3.2;
  let point = anchor + size*(basis[0]*uv.x*3.5+vec3f(drift.x,uv.y*2.48*lift,drift.y));
  let local = (point-vec3f(frame.x,frame.eye,frame.along))*basis;
  var v: Spray;
  v.position = vec4f(local.xy*2.*focal()/frame.size,nearPlane,local.z);
  v.uv = uv;
  v.flow = vec2f(age,base.x+base.y);
  v.anchor = anchor;
  return v;
}

@fragment fn sprayFragment(v: Spray) -> @location(0) vec4f {
  let uv = v.uv;
  let age = v.flow.x;
  let q = uv*vec2f(5.,3.) + vec2f(v.flow.y,-age*2.);
  let curl = detail(q);
  let mist = detail(q*4.+curl*3.);
  let drops = noise(q*104.);
  let radius = length(vec2f(uv.x*(1.86-.86*uv.y),uv.y-.34));
  let body = .405-radius+.54*(curl-.5)+.36*(mist-.5)+.27*(drops-.5);
  let opacity = smoothstep(-.19,.055,body)*smoothstep(.12,.3,age)*
    (1.-smoothstep(.46,.73,age))*smoothstep(0.,.09,uv.y);
  let sunward = dot(camera()[0],sunlight());
  let amber = vec3f(1.,.865,.625);
  let light = mix(vec3f(.73,.81,.95),amber,beam()*saturate(.68+sunward*uv.x));
  let color = light*(.742+.27*mist+.22*drops)*cloudLight(v.anchor);
  return vec4f(surfaceLight(color)*frame.exposure,opacity);
}
`;
