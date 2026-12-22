// Metres in the terrain coordinate system. Intersect the same layer from
// the eye (clouds), a wet surface (reflection) or towards the sun (shade).
export const atmosphere = /* wgsl */ `
const cloudBase = 86.;

fn dusk() -> f32 { return 1.-frame.sunHeight; }
fn grey() -> f32 { return select(0.,1.,frame.clouds==2.); }
fn beam() -> f32 { return (1.-grey())*(1.-.72*dusk()); }

fn cloudPoint(p: vec3f, dir: vec3f) -> vec2f {
  let distance = (cloudBase-p.y)/dir.y;
  return (p.xz + distance*dir.xz - windAxis()*frame.travel)/89. + frame.skySeed;
}

fn density(uv: vec2f) -> f32 {
  let swirl = detail(uv*3.7);
  return detail(uv+.29*swirl)+.14*(swirl-.5);
}

fn cover(p: vec3f) -> f32 {
  if (frame.clouds!=1.) { return grey(); }
  let uv = cloudPoint(p,sunlight());
  return smoothstep(.45,.61,density(uv));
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
  let haze = smoothstep(.015,.19,elevation);
  let field = density(uv);
  let wisps = detail(uv*13.+field*4.);
  let thickness = field+.13*(wisps-.5)+.052*(noise(uv*61.)-.5);
  if (frame.clouds==2.) {
    let stratus = (thickness-.5)*.24+.042*alignment;
    return base + stratus*haze*(1.-.48*dusk());
  }
  let alpha = smoothstep(.47,.60,thickness);
  let upwind = density(uv+.095*sun.xz);
  let edge = saturate(.44+(field-upwind)*3.6+(wisps-.5)*.72);
  let lining = pow(alignment,9.)*(1.-smoothstep(.48,.625,thickness));
  let warm = 1.-smoothstep(.1,.56,sun.y);
  let shade = mix(vec3f(.62,.666,.731),vec3f(.32,.296,.355),warm);
  let lit = mix(vec3f(1.,.998,.96),vec3f(1.,.695,.438),warm);
  let bounce = mix(shade,lit,edge*(1.-.48*warm));
  let tint = bounce*mix(vec3f(1.),vec3f(.68,.57,.65),dusk());
  return mix(base,tint+lining*vec3f(.99,.69,.35),haze*alpha);
}

fn evening(ray: vec3f, d: f32) -> vec3f {
  let y = max(0.,ray.y);
  let zenith = mix(vec3f(.51,.596,.635),vec3f(.21,.382,.49),smoothstep(.23,.81,y));
  let air = mix(vec3f(.28,.274,.31),zenith,1.-exp(-8.*y));
  let sunward = exp(-3.6*d);
  let glow = vec3f(.64,.235,.058)*sunward + vec3f(.36,.41,.183)*exp(-8.*d);
  return air + glow + vec3f(.23,.4,.257)*exp(-27.*d);
}
`;
