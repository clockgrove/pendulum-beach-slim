const linear = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function luminance(data, i) {
  return 0.2126 * linear[data[i]] + 0.7152 * linear[data[i + 1]] + 0.0722 * linear[data[i + 2]];
}

function bounds(study, frame, name) {
  const box = study.regions[name];
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isInteger)) {
    throw new Error(`invalid region: ${name}`);
  }
  const [x, y, w, h] = box;
  if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > study.width || y + h > study.height) {
    throw new Error(`region outside reference: ${name}`);
  }
  const mapX = x => Math.round(x * frame.width / study.width);
  const mapY = y => Math.round(y * frame.height / study.height);
  return { left: mapX(x), right: mapX(x + w), top: mapY(y), bottom: mapY(y + h) };
}

function means({ data, width }, { left, right, top, bottom }) {
  const count = (right - left) * (bottom - top);
  if (!count) return { rgb: null, light: null };
  const rgb = [0, 0, 0];
  let sum = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) rgb[c] += data[i + c];
      sum += luminance(data, i);
    }
  }
  return { rgb: rgb.map(c => c / count), light: sum / count };
}

function scale(study, frame, { region, axis, tone, threshold, metric, minWidth = 0 }) {
  if (!["x", "y"].includes(axis) || !["light", "dark"].includes(tone) ||
      !Number.isFinite(threshold) || threshold < 0 || threshold > 1 ||
      !Number.isFinite(minWidth) || minWidth < 0 || !["width", "spacing"].includes(metric)) {
    throw new Error(`invalid scan: ${region}`);
  }
  const { left, right, top, bottom } = bounds(study, frame, region);
  const horizontal = axis === "x";
  const [first, end] = horizontal ? [left, right] : [top, bottom];
  const [startLine, endLine] = horizontal ? [top, bottom] : [left, right];
  const referenceSize = horizontal ? study.width : study.height;
  const frameSize = horizontal ? frame.width : frame.height;
  // Dividing first can round an exact boundary past an inclusive limit.
  const referencePixels = length => length * referenceSize / frameSize;
  const counts = new Map();
  let total = 0;
  for (let line = startLine; line < endLine; line++) {
    let start = null;
    let previous = null;
    for (let p = first; p < end; p++) {
      const pixel = horizontal ? line * frame.width + p : p * frame.width + line;
      const light = luminance(frame.data, pixel * 3) >= threshold;
      if (light === (tone === "light")) {
        start ??= p;
      } else if (start !== null) {
        // Only runs bracketed on both sides have a known width and centre.
        if (start > first && referencePixels(p - start) >= minWidth) {
          const centre = (start + p) / 2;
          if (metric === "width" || previous !== null) {
            const length = metric === "width" ? p - start : centre - previous;
            counts.set(length, (counts.get(length) ?? 0) + 1);
            total++;
          }
          previous = centre;
        }
        start = null;
      }
    }
  }
  if (!total) return null;
  // Find both middle ranks without storing one sample per run.
  let cumulative = 0;
  let lower;
  for (const length of [...counts.keys()].sort((a, b) => a - b)) {
    cumulative += counts.get(length);
    if (cumulative >= total / 2) lower ??= length;
    if (cumulative > total / 2) {
      return referencePixels((lower + length) / 2);
    }
  }
}

function result(name, { target, tolerance }, value, colour = false) {
  const valid = colour
    ? Array.isArray(target) && target.length === 3 && target.every(Number.isFinite)
    : Number.isFinite(target);
  if (!Number.isFinite(tolerance) || tolerance < 0 || !valid) {
    throw new Error(`invalid target or tolerance: ${name}`);
  }
  const within = (actual, expected) => Math.abs(actual - expected) <= tolerance;
  const pass = Array.isArray(value)
    ? value.every((channel, i) => within(channel, target[i]))
    : value !== null && within(value, target);
  return { name, target, tolerance, value, pass };
}

export function measure(study, frame) {
  if (![study.width, study.height, frame.width, frame.height].every(n => Number.isSafeInteger(n) && n > 0) ||
      frame.data.length !== frame.width * frame.height * 3) {
    throw new Error("invalid study or RGB frame dimensions");
  }
  if (![study.colours, study.ratios, study.scales].every(group => Array.isArray(group) && group.length)) {
    throw new Error("study needs colours, ratios and scales");
  }
  const averages = new Map();
  function region(name) {
    if (!averages.has(name)) averages.set(name, means(frame, bounds(study, frame, name)));
    return averages.get(name);
  }

  const rows = [];
  for (const colour of study.colours) {
    rows.push(result(`colour ${colour.region}`, colour, region(colour.region).rgb, true));
  }
  for (const ratio of study.ratios) {
    const a = region(ratio.numerator).light;
    const b = region(ratio.denominator).light;
    rows.push(result(`luminance ${ratio.numerator}/${ratio.denominator}`, ratio, a === null || !b ? null : a / b));
  }
  for (const feature of study.scales) {
    rows.push(result(`${feature.name} ${feature.metric} (px)`, feature, scale(study, frame, feature)));
  }
  return rows;
}
