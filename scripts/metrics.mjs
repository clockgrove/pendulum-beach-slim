// Coordinates and lengths are in the study photograph's pixel grid.
const linear = Array.from({ length: 256 }, (_, byte) => {
  const s = byte / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});

function luminance(data, i) {
  return 0.2126 * linear[data[i]] + 0.7152 * linear[data[i + 1]] + 0.0722 * linear[data[i + 2]];
}

function sample(data, width, [x, y, w, h]) {
  const rgb = [0, 0, 0];
  let light = 0;
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) {
      const i = (row * width + col) * 3;
      for (let c = 0; c < 3; c++) rgb[c] += data[i + c];
      light += luminance(data, i);
    }
  }
  return { rgb: rgb.map(v => Math.round(v / (w * h))), light: light / (w * h) };
}

function median(values) {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return (values[mid] + values[values.length - 1 - mid]) / 2;
}

function featureLength(data, width, { box: [x, y, w, h], axis, threshold, tone, statistic, min = 1 }) {
  const horizontal = axis === 'x';
  const span = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const step = horizontal ? 3 : width * 3;
  const lengths = [];
  for (let line = 0; line < lines; line++) {
    const start = (y * width + x + line * (horizontal ? width : 1)) * 3;
    let run = 0;
    let longest = 0;
    let previousCentre;
    let last = 0;
    for (let pos = 0; pos <= span; pos++) {
      if (pos < span) {
        const light = luminance(data, start + pos * step) >= threshold;
        if (tone === (light ? 'light' : 'dark')) {
          run++;
          continue;
        }
      }
      if (run >= min) {
        longest = Math.max(longest, run);
        last = run;
        // For cells and spacing, omit fragments clipped by either end of the scan.
        if (pos > run && pos < span) {
          if (statistic === 'chord') lengths.push(run);
          if (statistic === 'spacing') {
            const centre = pos - run / 2;
            if (previousCentre !== undefined) lengths.push(centre - previousCentre);
            previousCentre = centre;
          }
        }
      }
      run = 0;
    }
    if (statistic === 'longest') lengths.push(longest);
    if (statistic === 'last') lengths.push(last);
  }
  return median(lengths);
}

export function measure(study, data) {
  const { width, regions, ratio, features } = study;
  const results = [];
  const samples = {};
  for (const [name, { box, rgb, tolerance }] of Object.entries(regions)) {
    const value = sample(data, width, box);
    samples[name] = value.light;
    results.push({
      name, unit: 'sRGB', target: rgb, tolerance, value: value.rgb,
      within: value.rgb.every((v, c) => Math.abs(v - rgb[c]) <= tolerance)
    });
  }
  const { numerator, denominator } = ratio;
  const relative = samples[numerator] / samples[denominator];
  const add = (name, unit, { target, tolerance }, value) => {
    results.push({ name, unit, target, tolerance, value,
      within: value !== null && Math.abs(value - target) <= tolerance });
  };
  add(numerator + ' / ' + denominator, 'Y ratio', ratio, Number.isFinite(relative) ? relative : null);
  for (const feature of features) {
    add(feature.name, 'ref px', feature, featureLength(data, width, feature));
  }
  return results;
}
