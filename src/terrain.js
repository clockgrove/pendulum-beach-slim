// Metres. x runs up the beach, z along the strand, y=0 is still water.
const slope = .055;

// Evaluate the same profile with numbers for water and expressions for WGSL.
function profile(x, z, { sum, mul, sin, saturate }) {
  const wave = (amplitude, across, along) =>
    mul(amplitude, sin(sum(mul(across, x), mul(along, z))));
  const phase = sum(mul(36, x), mul(2.2, z), wave(2.4, 2.7, 1.8),
    wave(1.8, 4.1, -3.8), wave(.32, 9, 10));
  const strength = saturate(mul(sum(x, -.6), .38));
  const ripples = mul(sum(.001, mul(.006, strength)),
    sum(sin(phase), mul(-.22, sin(mul(2, phase)))));
  return sum(mul(slope, x), wave(.014, .86, 1.33), wave(.009, 2.1, -.8), ripples);
}

const numbers = {
  sum: (...terms) => terms.reduce((a, b) => a + b),
  mul: (a, b) => a * b,
  sin: Math.sin,
  saturate: a => Math.max(0, Math.min(1, a)),
};

export function bedHeight(x, z) {
  return profile(x, z, numbers);
}

const expression = profile("p.x", "p.y", {
  sum: (...terms) => `(${terms.join(" + ")})`,
  mul: (a, b) => `(${a} * ${b})`,
  sin: a => `sin(${a})`,
  saturate: a => `saturate(${a})`,
});

export const bedShader = /* wgsl */ `
const bedSlope = ${slope};
fn bed(p: vec2f) -> f32 {
  return ${expression};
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
  [-2.1, 11.65, 1.26, 1.48, .9], [-.56, 10.3, .42, .46, .34],
  [1.21, 12.45, .51, .53, .73], [-4.31, 8.87, .85, .62, .6],
];

// The centre line is solid up to this fraction even with the cap and
// maximum erosion in stoneField. Leave at least 10 cm above still water.
export const solidFraction = .78;

// Conservative elliptical footprints for water displacement. The shader cuts
// facets and surface pits inside these bounds. Height is measured from the bed.
export function rocksNear(along) {
  const rocks = [];
  function add(x, z, rx, rz, height) {
    if (Math.abs(z - along) > 44) return;
    const base = bedHeight(x, z);
    if (base < 0) height = Math.max(height, (.10 - base) / solidFraction);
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
