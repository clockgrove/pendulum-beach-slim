export const scatter = /* wgsl */ `
fn shell(q: vec3f, id: f32, normal: vec3f, pixel: f32) -> vec3f {
  // Growth lines fan out from an off-centre hinge. The outermost
  // increments are thinner, and the mantle leaves rusty radial stripes.
  let hinge = vec2f(.48,-.69);
  let v = q.xz-hinge;
  let a = atan2(v.y,v.x);
  let radial = length(v);
  let r = radial/(sqrt(max(.001,1.-dot(hinge,hinge)+
    pow(abs(dot(hinge,normalize(v))),2.)))-dot(hinge,normalize(v)));
  let wave = (r+.29*r*r)*66.+.32*sin(a*11.+id*72.);
  let fade = 1.-smoothstep(.0004,.0015,pixel);
  let ridges = .084*sin(wave)-.12*pow(.5+.5*cos(wave),5.);
  let stripes = noise(vec2f(a*5.,id*227.));
  let rings = noise(vec2f(r*8.,id*83.));
  let stain = smoothstep(.43,.84,.62*stripes+.45*rings);
  let ivory = mix(vec3f(.77,.83,.89),vec3f(1.,.847,.616),id);
  let pigment = mix(ivory,vec3f(.68,.28,.094),stain);
  let rim = smoothstep(.85,.96,r);
  let lit = .61+.42*max(0.,dot(normal,sun))+.12*normal.y;
  var nacre = pigment*lit+fade*ridges+.1*rim;
  if (id<.28) {
    let bowl = mix(vec3f(.36,.095,.13),vec3f(.64,.31,.23),r*r);
    nacre = mix(bowl*(.7+.4*normal.y)+.036*sin(wave),ivory,smoothstep(.81,.94,r));
  }
  return nacre;
}

fn scatter(o: vec3f, ray: vec3f, dist: f32, pixel: f32, base: vec3f, light: f32) -> vec3f {
  let p = o+ray*dist;
  let bank = distance(p.xz,vec2f(3.,-7.))<.35;
  let size = select(.14,.043,bank);
  let cell = floor(p.xz/size);
  var closest = dist;
  var shade = 1.;
  var object = base;
  for (var i=-1; i<=1; i++) {
    for (var j=-1; j<=1; j++) {
      let c = cell+vec2f(f32(i),f32(j));
      let id = hash(c);
      let pos = (c+.5+(vec2f(hash(c+33.),hash(c-9.))-.5)*.58)*size;
      let line = .5+.45*sin(pos.y*2.6+pos.x*1.34+noise(pos*1.6)*2.);
      if (!bank && id>.16+.68*line) { continue; }
      let isShell = bank || hash(c+49.)<.18;
      let r = size*select(.048+.37*pow(hash(c+56.),2.),.39+.29*id,bank);
      let radius = vec3f(r,r*select(.72,.48,isShell),r*(.61+.34*hash(c+8.)));
      let center = vec3f(pos.x,bed(pos)-radius.y*select(.32,.08,bank),pos.y);
      let angle = id*32.;
      let a = cos(angle);
      let b = sin(angle);
      let turn = mat3x3f(vec3f(a,0,b),vec3f(0,1,0),vec3f(-b,0,a));
      let delta = turn*(center-p)/radius;
      let s = turn*sun/radius;
      let t = max(0.,dot(delta,s)/dot(s,s));
      let penumbra = .04+t*.023/r;
      let shadow = smoothstep(1.-penumbra,1.+penumbra,length(delta-t*s));
      let ao = smoothstep(.86,1.51,length(delta));
      shade = min(shade,(.43+.57*ao)*(.37+.63*shadow));

      let v = turn*ray/radius;
      let near = -dot(delta,v)/dot(v,v);
      let edge = delta+near*v;
      let disc = 1.-dot(edge,edge);
      if (disc<=0.) { continue; }
      let front = near+sqrt(disc/dot(v,v));
      if (dist-front>=closest || dist<front) { continue; }
      closest = dist-front;
      let q = -delta-v*front;
      let n = normalize(transpose(turn)*(q/radius));
      let hue = hash(c+17.);
      let grain = noise(q.xz*56.);
      let vein = detail(q.xz*5.+hue);
      let stone = mix(vec3f(.45,.56,.69),vec3f(.84,.787,.72),hue);
      let mottled = stone*(.87+.24*vein)+.14*(grain-.5);
      let projected = max(0.,dot(n,sun));
      let diffuse = .58+.44*projected+.10*n.y;
      object = mottled*diffuse*mix(vec3f(1.,.83,.74),vec3f(1.),frame.day);
      if (isShell) { object = shell(q,hue,n,pixel); }
      object *= (.57+.43*light)*smoothstep(-.31,.52,q.y);
    }
  }
  let result = select(base*mix(shade,1.,frame.day*.64),object,closest<dist);
  return mix(result,base,smoothstep(.004,.01,pixel));
}
`;
