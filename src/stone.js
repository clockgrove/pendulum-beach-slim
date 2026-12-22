import { solidFraction } from "./terrain.js";

export const stone = /* wgsl */ `
struct Boulder {
  center: vec3f, height: f32,
  radius: vec3f, pad: f32,
}
@group(0) @binding(1) var<storage,read> rocks: array<Boulder>;

fn strata(p: vec3f) -> f32 {
  return noise(p.xz+p.y*vec2f(.47,.82))*.55+noise(p.xy+p.z*vec2f(-.6,.7))*.45;
}

// Intersect a weathered stone inside its ellipsoid. Several joint planes
// give the mass broken shoulders and shelves before the finer erosion.
fn stoneField(q: vec3f, seed: f32) -> f32 {
  let a = sin(seed);
  let b = cos(seed);
  let v = vec3f(a*q.x+b*q.z,q.y,b*q.x-a*q.z);
  let cut = max(abs(v.x+.24*v.y)-.79,abs(v.z-.29*v.y)-.81);
  let cap = v.y+.31*v.z-.14*v.x-.88;
  let d = max(length(q)-.96,max(cut,cap));
  let p = v*vec3f(2.8,4.,2.8)+seed;
  return d+.17*(strata(p)-.35)+.07*(strata(p*3.6)-.36)+.025*(strata(p*11.)-.5);
}

// Fade the blocker and its projection together before the moving window ends.
fn rockFade(center: vec3f) -> f32 {
  return smoothstep(30.,40.,distance(center,vec3f(frame.across,frame.eye,frame.along)));
}

fn rockHit(o: vec3f, ray: vec3f, limit: f32) -> vec2f {
  var hit = vec2f(limit,-1.);
  for (var i=0u; i<u32(frame.count); i++) {
    let rock = rocks[i];
    if (rockFade(rock.center)>=1.) { continue; }
    let p = (o-rock.center)/rock.radius;
    let d = ray/rock.radius;
    let speed = length(d);
    let v = d/speed;
    let near = -dot(v,p);
    let offset = p+near*v;
    let disc = 1.-dot(offset,offset);
    if (disc<=0. || near< -1. || near-1.>hit.x*speed) { continue; }
    var t = max(0.,near-sqrt(disc));
    for (var j=0; j<36; j++) {
      let f = stoneField(p+t*v,rock.center.z*3.);
      // A grazing ray can exhaust its steps tracking one fold in front
      // of another. Close the interior at the last sample in that case.
      if (f<.001 || (j==35 && (disc>.48 || f<.009))) {
        if (t/speed<hit.x) { hit = vec2f(t/speed,f32(i)); }
        break;
      }
      t += max(.001,.48*f);
      if (t>near+sqrt(disc)) { break; }
    }
  }
  return hit;
}

const shadowFloor = .12;

fn directSun(light: f32) -> f32 {
  return beam()*saturate((light-shadowFloor)/(1.-shadowFloor));
}

// Project the finite solar disc into each blocker's local coordinates.
// Farther blockers subtend less of the disc. A second term closes the
// narrow skylight gap around the base even on the sunlit side.
fn rockLight(p: vec3f, receiver: i32) -> f32 {
  var light = 1.;
  for (var i=0; i<i32(frame.count); i++) {
    if (i==receiver) { continue; }
    let rock = rocks[i];
    let delta = rock.center-p;
    let u = delta/rock.radius;
    let d = sun/rock.radius;
    let t = max(0.,dot(u,d)/dot(d,d));
    let penumbra = .018+.016*t/rock.radius.y;
    let shadow = smoothstep(.87-penumbra,.87+penumbra,length(u-d*t));
    let contact = smoothstep(.78,1.38,length(u));
    light = min(light,mix(mix(shadowFloor,1.,shadow)*(.47+.53*contact),1.,rockFade(rock.center)));
  }
  return light;
}

fn visibility(p: vec3f, receiver: i32) -> f32 {
  return diffuseVisibility(rockLight(p,receiver));
}

fn colony(p: vec2f, base: vec3f, light: f32) -> vec3f {
  // Crowded conical calcareous plates around a recessed operculum.
  let cell = floor(p);
  var d = 2.;
  var local = vec2f(0.);
  var id = 0.;
  for (var i=-1; i<=1; i++) {
    for (var j=-1; j<=1; j++) {
      let c = cell+vec2f(f32(i),f32(j));
      let h = hash(c);
      let q = p-c-.5+.55*(vec2f(h,hash(c+18.))-.5);
      let r = length(q)*(.91+.27*hash(c-19.));
      if (r<d) { local=q; d=r; id=h; }
    }
  }
  let a = atan2(local.y,local.x);
  let ridge = cos(8.*a+id*77.)+.42*sin(21.*a)+.31*sin(39.*a);
  let lip = d+.014*ridge;
  let occlusion = smoothstep(.27,.58,lip);
  let radial = dot(normalize(local+.0001),vec2f(-.43,.9));
  let chalk = vec3f(.993,.966,.827)*(.79+.19*id+.078*ridge+
    radial*.27*smoothstep(.25,.36,lip)-.53*occlusion);
  let lid = vec3f(.54,.51,.43)*(.83+.24*radial+.11*ridge)*
    smoothstep(0.,.065,abs(local.y+(id-.5)*local.x*3.));
  let seam = 1.-.56*exp(-115.*abs(lip-.183));
  let shell = mix(lid,chalk,smoothstep(.157,.212,lip+.026*id))*seam;
  return mix(shell*light,base,smoothstep(.48,.59,lip));
}

fn wrack(p: vec2f) -> vec3f {
  // Overlapping olive fronds with a darker fold down the midrib.
  var color = vec3f(.044,.047,.032);
  for (var i=0; i<3; i++) {
    let q = p+f32(i)*7.37+.15*noise(p*2.3);
    let angle = f32(i)*.81-.44;
    let u = q*cos(angle)+vec2f(-q.y,q.x)*sin(angle);
    let k = u*vec2f(.9,.39)+vec2f(noise(u*.38)*.48,noise(u*.29));
    let id = hash(floor(k));
    let leaf = (fract(k)-.5)*vec2f(2.15,1.98);
    let r = length(leaf);
    let ridge = sqrt(max(0.,1.-r*r));
    let glint = exp(-68.*pow(abs(leaf.x+.36+.15*leaf.y),2.));
    let olive = vec3f(.205,.216,.14)*(.51+.67*id+.27*ridge);
    let wet = olive+vec3f(.49,.59,.58)*glint*ridge*id*(.09+noise(q*12.))-
      .064*exp(-28.*abs(leaf.x));
    color = mix(color,wet,smoothstep(.0,.59,ridge));
  }
  return color;
}

fn rockColor(p: vec3f, ray: vec3f, index: i32, pixel: f32) -> vec3f {
  let rock = rocks[index];
  let q = (p-rock.center)/rock.radius;
  let k = rock.center.z*3.;
  let e = vec3f(.004,0,0);
  let n = vec3f(stoneField(q+e,k)-stoneField(q-e,k),
                stoneField(q+e.yxy,k)-stoneField(q-e.yxy,k),
                stoneField(q+e.yyx,k)-stoneField(q-e.yyx,k));
  let uv = vec2f(p.z+.26*p.x,p.y+.17*p.x);
  let grain = detail(uv*118.);
  let fracture = strata(p*vec3f(97.,75.,82.));
  let facet = detail(uv*21.);
  let bump = vec3f(facet-.5,grain-.5,noise(uv*51.)-.5);
  let normal = normalize(normalize(n/rock.radius)+bump*.83);
  let sunlit = mix(.24,max(0.,dot(normal,sun)),beam());
  let shade = visibility(p,index);
  // Fit the tidal succession between the visible foot and the solid crest.
  // Keep the upper limit fixed on tall outcrops and texture sizes in metres.
  let base = rock.center.y+rock.radius.y-rock.height;
  let foot = max(0.,base);
  let crest = min(.60,base+${solidFraction}*rock.height);
  let elevation = (p.y-foot)*.60/(crest-foot);
  let stain = .072*(detail(uv*5.)-.5);
  let tide = elevation+stain;
  let dry = smoothstep(.17,.53,max(p.y,elevation)+stain);
  let veins = smoothstep(.68,.8,detail(uv*vec2f(3.,17.)+facet));
  let albedo = mix(vec3f(.18,.156,.147),vec3f(.62,.532,.435),dry);
  let texture = .39+.53*facet+.58*grain+.24*veins;
  let chalk = dry*smoothstep(.24,.76,fracture+.35*(grain-.5));
  let fresnel = pow(1.-saturate(dot(normal,-ray)),3.);
  let sheen = pow(saturate(dot(reflect(ray,normal),sun)),21.);
  let rim = 1.-smoothstep(.24,.52,dot(normalize(q/rock.radius),-ray));
  var color = albedo*texture*(vec3f(.29,.28,.30)+normal.y*.12+sunlit*shade*mix(vec3f(.84),gold,beam())*1.56);
  color += (.30*fresnel*vec3f(.83,.85,.97)+vec3f(1.,.81,.62)*sheen*beam()*1.57*shade)*(1.-.52*dry);
  // The seaward shoulders catch the sky most strongly. Break up
  // their reflection where the dry, grainy surface scatters light.
  let backlit = smoothstep(.72,.865,dot(ray,sun));
  color += vec3f(.49,.455,.414)*rim*beam()*shade*max(0.,q.y)*(.76+.5*facet)*
    mix(.13+.55*fracture,1.,backlit);
  color += chalk*vec3f(.108,.094,.075)*(.52+.48*shade)*smoothstep(.22,.68,tide);
  color /= 1.+.44*max(color-.43,vec3f(0.));
  if (tide>.012 && tide<.5) {
    let band = smoothstep(.012,.094,tide)*(1.-smoothstep(.39,.5,tide));
    let belt = smoothstep(.285,.30,elevation+.09*(detail(uv*14.)-.5)+.08*(p.z-rock.center.z));
    let growth = vec2f(p.z,p.y)+.12*p.x;
    let diffuse = min(1.,.52+.5*shade*sunlit+.8*frame.day);
    let film = wrack(growth*vec2f(58.,64.)+p.y*21.)*(.72+.53*grain)*diffuse;
    let ao = (.39+.61*shade)*(.31+.65*sunlit+.74*frame.day);
    var crust = vec3f(.59,.53,.41)*ao*(.54+.66*grain);
    if (pixel<.005) {
      let plates = colony(growth*66.,color,ao)*(.79+.4*noise(growth*994.));
      crust = mix(plates,crust,smoothstep(.002,.005,pixel));
    }
    let coverage = smoothstep(.04,.35,detail(uv*9.)+.42*(facet-.5));
    color = mix(color,mix(crust,film,belt),band*coverage);
  }
  // Spray wets the lower ledges, darkening the mineral beneath a
  // film that reflects the cool sky on the shaded side.
  let spray = smoothstep(8.,16.,frame.wind)*(1.-dry);
  let skylight = vec3f(.006,.037,.084)*(1.-sunlit);
  return color*(1.-.26*spray)+skylight*spray;
}
`;
