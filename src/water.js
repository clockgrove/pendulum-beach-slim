export const water = /* wgsl */ `
// Air to water. Use the bent ray for both the bed intercept and the
// distance travelled through the absorbing medium.
fn transmitted(ray: vec3f, n: vec3f) -> vec3f {
  return refract(ray,n,1./1.333);
}

fn reflectance(ray: vec3f, n: vec3f) -> f32 {
  return .0204+.9796*pow(1.-saturate(dot(-ray,n)),5.);
}

fn column(color: vec3f, path: f32) -> vec3f {
  let transmittance = exp(-path*vec3f(4.8,2.1,1.48));
  let scatter = mix(vec3f(.058,.425,.277),vec3f(.032,.179,.32),smoothstep(.19,.485,path));
  return sqrt(mix(scatter*scatter,color*color,transmittance));
}

// The envelope of small moving lenses. Near the boundary of two
// neighbouring wavelets, sunlight from both sides collects in a fold.
fn folds(p: vec2f) -> f32 {
  let cell = floor(p);
  var near = 8.;
  var next = 8.;
  for (var y=-1; y<=1; y++) {
    for (var x=-1; x<=1; x++) {
      let k = vec2f(f32(x),f32(y));
      let id = cell+k;
      let seed = vec2f(hash(id),hash(id+17.));
      let centre = .5+.41*sin(6.283*seed+frame.time*(1.+seed));
      let d = length(k+centre-fract(p));
      next = min(next,max(near,d));
      near = min(near,d);
    }
  }
  return next-near;
}

fn focus(q: vec3f, depth: f32, footprint: f32, direct: f32) -> f32 {
  let strength = direct*smoothstep(0.,.009,depth)*(1.-smoothstep(.12,.48,depth))
    *(1.-smoothstep(.002,.013,footprint));
  if (strength<=0.) { return 0.; }
  // Back-project towards the sun through the mean surface. The same
  // wind ripples bend this projection and the viewer's ray.
  let incoming = transmitted(-sun,vec3f(0,1,0));
  let p = q.xz + incoming.xz*depth/incoming.y + vec2f(0,frame.seed*7.31);
  let slope = ripples(p,.012);
  let uv = (p+.061*slope-.084*windAxis()*frame.time)*12.;
  let warp = vec2f(noise(uv*1.7),noise(uv*1.7+31.));
  let lens = uv+.35*warp+.065*vec2f(noise(uv*6.),noise(uv*6.+9.));
  let gap = folds(lens);
  let width = .013+.038*noise(uv*2.);
  let blur = footprint*18.;
  let core = exp(-pow(gap/(width+blur),2.))*width/(width+blur);
  let halo = exp(-gap*9.);
  // Small capillaries remain in focus in the last centimetres of wash.
  var light = (.42+.28*noise(uv*2.+7.))*core+.112*halo;
  if (depth<.028 && footprint<.003) {
    let fine = folds(lens*4.9+warp);
    let lace = exp(-fine*11.);
    let thin = (1.-smoothstep(.008,.028,depth))*(1.-smoothstep(.0006,.003,footprint));
    light = mix(light,light*.39+.46*lace,thin);
  }
  return strength*light;
}

fn interfaceLight(ray: vec3f, n: vec3f, through: vec3f, direct: f32) -> vec3f {
  let reflected = reflect(ray,n);
  let along = dot(normalize(ray.xz+vec2f(.00001)),normalize(sun.xz));
  let backlit = pow(max(0.,along),4.);
  let skyLight = sky(reflected,.01)*sunsetTint(backlit,sun.y);
  let glint = exp(-1200.*(1.-saturate(dot(reflected,sun))));
  let lightMix = mix(through*through,skyLight*skyLight,reflectance(ray,n));
  return sqrt(lightMix+gold*glint*direct*3.);
}

fn shallow(surface: vec3f, ray: vec3f, footprint: f32) -> vec3f {
  let p = surface.xz+vec2f(0,frame.seed*7.31);
  let slope = ripples(p,max(.003,footprint))*.57;
  let n = normalize(vec3f(-slope.x,1.,-slope.y));
  let bent = transmitted(ray,n);
  let path = max(0.,sandDistance(surface,bent));
  let q = surface+path*bent;
  let light = rockLight(q,-1);
  let shade = mix(light,1.,frame.day*.64);
  let sandColor = sand(q.xz,1.,vec3f(0.),footprint,shade,true);
  // Clip against the viewer, since a pebble can stand taller than the film.
  let eye = vec3f(frame.across,frame.eye,frame.along);
  let dist = distance(eye,surface)+path;
  let base = scatter(q,bent,dist,dist/focal(),sandColor,shade);
  let direct = directSun(light);
  let net = focus(q,surface.y-q.y,footprint,direct*base.direct);
  let diffuse = frame.day*(1.-smoothstep(0.,.023,surface.y-q.y));
  let bedLight = max(vec3f(0.),base.rgb+diffuse*vec3f(.075,.093,.16)*shade+vec3f(1.,.937,.783)*net);
  let through = column(bedLight,path);
  return interfaceLight(ray,n,through,direct);
}
`;
