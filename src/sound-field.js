function source(kind) {
  return { kind, level: 0, x: 0, y: 0, z: 0 };
}

function add(sound, strength, x, y, z) {
  sound.level += strength;
  sound.x += strength * x;
  sound.y += strength * y;
  sound.z += strength * z;
}

// Place the voice at the centre of activity. The reference strength per
// strip gives half volume, leaving headroom for larger storm waves.
function finish(sound, area, reference) {
  if (sound.level === 0) return;
  sound.x /= sound.level;
  sound.y /= sound.level;
  sound.z /= sound.level;
  const strength = sound.level * area;
  sound.level = strength / (strength + reference);
}

export function soundSources(field, weather, pose) {
  const { width, height, spacing, data, bed } = field;
  const area = spacing * spacing;
  const sounds = [];
  for (let strip = 0; strip < 3; strip++) {
    const boom = source("break");
    const wash = source("wash");
    const pebbles = source("pebbles");
    const end = Math.floor(((strip + 1) * height) / 3);
    for (let row = Math.floor((strip * height) / 3); row < end; row++) {
      const z = field.z + row * spacing;
      for (let col = 0; col < width; col++) {
        const i = row * width + col;
        const h = data[4 * i];
        if (h <= 0.005) continue;
        const x = field.x + col * spacing;
        const y = bed[i] + h;
        const u = data[4 * i + 1];
        const foam = data[4 * i + 3];

        // Swash also carries old foam. Require a shoreward, steep leading
        // face above the solver's depth-limited breaking threshold.
        if (bed[i] < 0 && y > -0.39 * bed[i] && u > 0 && foam > 0 && col + 1 < width) {
          const slope = (y - bed[i + 1] - data[4 * (i + 1)]) / spacing;
          if (slope > 0.05) add(boom, foam * h * u * (slope - 0.05), x, y, z);
        }

        if (h >= 0.18 || bed[i] <= -0.1) continue;
        const v = data[4 * i + 2];
        const speed = Math.sqrt(u * u + v * v);
        if (speed > 0.1) add(wash, (speed - 0.1) ** 2, x, y, z);
        if (x >= 0 && u < -0.15) add(pebbles, (u + 0.15) ** 2, x, bed[i], z);
      }
    }
    finish(boom, area, 0.02);
    finish(wash, area, 4);
    finish(pebbles, area, 0.4);
    sounds.push(boom, wash, pebbles);
  }
  sounds.push({
    kind: "wind",
    level: weather.wind / 30,
    x: pose.x - 4 * Math.cos(weather.direction),
    y: pose.y,
    z: pose.z - 4 * Math.sin(weather.direction),
  });
  return sounds;
}
