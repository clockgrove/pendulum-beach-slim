export const ground = /* wgsl */ `
// Start above all relief. Advance by the clearance divided by an upper
// bound on approach speed, so grazing rays meet the near face of a crest.
fn sandDistance(o: vec3f, ray: vec3f) -> f32 {
  let slope = bedSlope*ray.x-ray.y;
  if (slope <= 0.) { return 1e5; }
  let y = o.y-bedSlope*o.x;
  let plane = y/slope;
  if (plane > 45.) { return plane; }
  var t = max(0.,(y-.032)/slope);
  let approach = slope+.45*abs(ray.x)+.14*abs(ray.z);
  for (var i=0; i<14; i++) {
    let q = o+t*ray;
    let gap = q.y-bed(q.xz);
    t += gap/approach;
    if (abs(gap)<.0001) { break; }
  }
  return mix(t,plane,smoothstep(26.,45.,plane));
}

fn sandNormal(p: vec2f, pixel: f32) -> vec3f {
  let dx = vec2f(.002,0);
  let n = vec3f(bed(p-dx)-bed(p+dx),.004,bed(p-dx.yx)-bed(p+dx.yx));
  return normalize(mix(n/.004,vec3f(-bedSlope,1,0),smoothstep(.014,.07,pixel)));
}

fn sand(p: vec2f, wet: f32, ray: vec3f, footprint: f32, shade: f32, submerged: bool) -> vec3f {
  let normal = sandNormal(p,footprint);
  let drift = detail(p*vec2f(.8,.36));
  let streaks = noise(p*vec2f(9.,1.5)+drift*4.);
  let pits = detail(p*vec2f(38.,57.));
  // At grazing sun angles the lee face falls into shadow even for
  // small changes in slope. Keep that contrast at standing height.
  let sunward = smoothstep(-.03,min(.31,.035+sun.y*1.35),dot(normal,sun));
  let dry = mix(vec3f(.315,.261,.213),vec3f(.55,.425,.281),mix(.48,sunward,beam()));
  // Pale shell gravel higher on the strand scatters more diffuse light
  // than the fine brown sand at the wash, even when both are dry.
  let gravel = smoothstep(2.9,4.,p.x);
  let albedo = mix(vec3f(.548,.49,.455),vec3f(.756,.739,.719),gravel);
  let daylight = albedo*(.84+.2*normal.y+.1*dot(normal,sun));
  let dark = vec3f(.29,.224,.19) * (.84+.19*drift+.11*streaks);
  let damp = smoothstep(0.,.54,wet);
  let diffuse = mix(dry,vec3f(.38,.32,.312),.73*frame.haze);
  let tint = mix(mix(diffuse,daylight,frame.day),dark+.044*frame.haze,damp);
  let fine = noise(p*860.);
  let grit = noise(p*322.);
  let grains = (fine-.5)*.38*(1.-smoothstep(.001,.004,footprint)) +
    (grit-.5)*.21*(1.-smoothstep(.002,.012,footprint));
  let chips = smoothstep(.67,.84,pits)*(1.-smoothstep(.005,.022,footprint));
  let texture = (grains*(.21+.79*max(sunward,frame.day))-.17*chips+.1*(streaks-.5)+.11*(pits-.5))*(1.-.68*damp);
  let fines = (noise(p*185.)-.5)*.118+(noise(p*74.)-.5)*.066;
  let mottled = wet*(fines+.09*(pits-.5))*(1.-smoothstep(.006,.037,footprint));
  let specks = smoothstep(.72,.88,noise(p*111.))*(1.-smoothstep(.001,.005,footprint));
  if (submerged) {
    // The specular interface is now above us. Keep the mineral streaks,
    // coarse grains and bits of dark shell, without wet sand's sky gloss.
    let base = mix(vec3f(.51,.38,.26),vec3f(.58,.53,.473),sun.y);
    let flecks = smoothstep(.82,.97,noise(p*318.+streaks))*(1.-smoothstep(.001,.004,footprint));
    let mineral = base*(.8+.24*drift+.13*streaks)+texture+mottled-.033*specks-.23*flecks;
    return mineral * mix(vec3f(.34,.39,.48),vec3f(1.),shade);
  }
  let flecks = .19*(1.-.86*damp)*specks*(1.-smoothstep(4.6,5.25,p.x));
  let color = tint*(.88+.18*drift)+(texture-flecks+mottled)*(1.-.58*frame.haze);
  let grainsLit = color * mix(vec3f(.34,.39,.48),vec3f(1.),shade);

  // The connected film breaks up before the grains dry. Its free surface
  // bridges the steep grain ridges, following only the broad beach slope.
  let film = smoothstep(.31,.72,wet+.15*(drift-.5)+.055*(pits-.5));
  if (film<=0.) { return grainsLit; }
  let relief = mix(vec3f(-bedSlope,1.,0.),normal,.021);
  let ripple = vec2f(streaks-.5,noise(p*vec2f(17.,68.))-.5);
  let n = normalize(relief+vec3f(ripple.x,0.,ripple.y)*.015);
  let reflected = reflect(ray,n);
  let facing = saturate(dot(n,-ray));
  let sheen = .045+.955*(1.-smoothstep(.06,.72,facing));
  let glint = exp(-1900.*dot(reflected-sun,reflected-sun))*beam()*shade;
  let image = sky(reflected,.004+.024*(1.-film))+.95*gold*glint;
  return mix(grainsLit,image,film*sheen);
}
`;
