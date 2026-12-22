// Metres. x runs up the beach, z along the strand, y=0 is still water.
// Use the same phase function in the renderer and in CPU water queries.
const phase = (x, z) => 36 * x + 2.2 * z + 2.4 * Math.sin(2.7 * x + 1.8 * z) +
  1.8 * Math.sin(4.1 * x - 3.8 * z) + .32 * Math.sin(9 * x + 10 * z);

export function bedHeight(x, z) {
  const a = phase(x, z);
  const strength = Math.max(0, Math.min(1, (x - .6) * .38));
  return .055 * x + .014 * Math.sin(.86 * x + 1.33 * z) +
    .009 * Math.sin(2.1 * x - .8 * z) +
    (.001 + .006 * strength) * (Math.sin(a) - .22 * Math.sin(2 * a));
}

export const bedShader = /* wgsl */ `
fn bed(p: vec2f) -> f32 {
  let x = p.x;
  let z = p.y;
  let a = 36.*x + 2.2*z + 2.4*sin(2.7*x+1.8*z) +
    1.8*sin(4.1*x-3.8*z) + .32*sin(9.*x+10.*z);
  return .055*x + .014*sin(.86*x+1.33*z) + .009*sin(2.1*x-.8*z) +
    (.001+.006*saturate((x-.6)*.38))*(sin(a)-.22*sin(2.*a));
}
`;

// The near shoal and a few outcrops above the wash. Keep a walking lane at x=.38.
const outcrops = [
  [-.96, 6.6, .91, .82, .85], [-1.72, 6.23, .42, .5, .43],
  [-.85, 5.95, .46, .39, .34], [-2.63, 4.8, .6, .57, .48],
  [-1.66, 3.41, .31, .42, .33], [-.7, 3.06, .36, .25, .28],
  [1.83, 4.85, .81, .62, 1.08], [2.51, 4.54, .52, .54, .57],
  [1.35, 4.22, .29, .28, .36], [1.46, 3.38, .16, .21, .2],
  [3.73, 7.97, 1.37, 1.41, 1.73], [3.19, 6.44, .65, .71, .54],
  [-2.1, 10.8, 1.26, 1.03, .56], [-.56, 10.3, .42, .46, .34],
  [1.21, 12.45, .51, .53, .73], [-4.31, 8.87, .85, .62, .6],
];

// Conservative elliptical footprints for water displacement. The shader cuts
// facets and surface pits inside these bounds. Height is measured from the bed.
export function rocksNear(along) {
  const rocks = [];
  function add(x, z, rx, rz, height) {
    if (Math.abs(z - along) > 44) return;
    const base = bedHeight(x, z);
    rocks.push({ x, z, rx, rz, base, height, top: base + height });
  }
  for (const rock of outcrops) add(...rock);

  // Each section is independent so the same shoal is seen on the return walk.
  const section = Math.floor(along / 10);
  for (let i = section - 5; i <= section + 5; i++) {
    let state = Math.imul(i, 2654435761) ^ 0x7a58cc;
    const random = () => ((state = Math.imul(1664525, state) + 1013904223) >>> 0) / 2 ** 32;
    for (let j = 0; j < 5; j++) {
      const z = i * 10 + random() * 10;
      const r = .21 + random() ** 2 * 1.25;
      const x = j < 3 ? -.4 - r - random() * 7 : .95 + r + random() * 4;
      if (z < -3 || z > 14) add(x, z, r, r * (.55 + random()), r * (.55 + random()));
    }
  }
  return rocks;
}
