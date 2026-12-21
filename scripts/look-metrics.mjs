import sharp from "sharp";

const maxPixels = 40_000_000;
const maxSide = 16_384;

export async function readImage(path, format) {
  const image = sharp(path, { limitInputPixels: maxPixels, failOn: "warning" });
  const metadata = await image.metadata();
  if (!["jpeg", "png"].includes(format) || metadata.format !== format || metadata.pages > 1) {
    throw new Error(`Expected a single ${format.toUpperCase()} image at ${path}`);
  }
  const { width, height } = metadata;
  if (width > maxSide || height > maxSide) throw new Error(`Image exceeds ${maxSide} pixels per side`);
  const data = await image.flatten({ background: "black" }).toColourspace("srgb").raw().toBuffer();
  return { data, width, height };
}

export async function writePair(left, right, outputPath) {
  for (const { width, height } of [left, right]) {
    if (width > maxSide || height > maxSide || width * height > maxPixels) {
      throw new Error("Pair input is too large");
    }
  }
  const width = left.width + right.width;
  const height = Math.max(left.height, right.height);
  const data = Buffer.alloc(width * height * 3);
  function place(image, x) {
    const stride = image.width * 3;
    for (let y = 0; y < image.height; y++) {
      image.data.copy(data, (y * width + x) * 3, y * stride, (y + 1) * stride);
    }
  }
  place(left, 0);
  place(right, left.width);
  const raw = { width, height, channels: 3 };
  await sharp(data, { raw, limitInputPixels: width * height }).png().toFile(outputPath);
}

const linear = Array.from({ length: 256 }, (_, byte) => {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function luminance(data, i) {
  return 0.2126 * linear[data[i]] + 0.7152 * linear[data[i + 1]] + 0.0722 * linear[data[i + 2]];
}

function bounds([x, y, w, h], [width, height], image) {
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w <= 0 || h <= 0 ||
      x + w > width || y + h > height) throw new Error("Invalid reference box");
  const sx = image.width / width, sy = image.height / height;
  return [Math.round(x * sx), Math.round(y * sy), Math.round((x + w) * sx), Math.round((y + h) * sy)];
}

function regionMeans({ data, width }, [x0, y0, x1, y1]) {
  const sums = [0, 0, 0, 0];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 3;
      sums[0] += data[i];
      sums[1] += data[i + 1];
      sums[2] += data[i + 2];
      sums[3] += luminance(data, i);
    }
  }
  const count = (x1 - x0) * (y1 - y0);
  return sums.map(sum => count ? sum / count : null);
}

function featureSize(image, size, feature) {
  const { axis, tone, metric, threshold, minWidth = 0 } = feature;
  if (!["x", "y"].includes(axis) || !["bright", "dark"].includes(tone) ||
      !["width", "spacing"].includes(metric) || !(threshold >= 0 && threshold <= 1)) {
    throw new Error("Invalid feature measurement");
  }
  const [x0, y0, x1, y1] = bounds(feature.box, size, image);
  const horizontal = axis === "x";
  const length = horizontal ? x1 - x0 : y1 - y0;
  const lines = horizontal ? y1 - y0 : x1 - x0;
  const scale = horizontal ? size[0] / image.width : size[1] / image.height;
  const step = horizontal ? 3 : image.width * 3;
  // Half-pixel bins preserve distances between even and odd run centres.
  const bins = new Uint32Array(2 * length + 1);
  let count = 0;
  for (let line = 0; line < lines; line++) {
    let i = (y0 * image.width + x0 + line * (horizontal ? image.width : 1)) * 3;
    let start = null, previous = null;
    for (let p = 0; p < length; p++, i += step) {
      const bright = luminance(image.data, i) >= threshold;
      if (bright === (tone === "bright")) {
        start ??= p;
      } else if (start !== null) {
        // Require both crossings inside the box, including for spacing.
        const width = p - start;
        if (start > 0 && width * scale >= minWidth) {
          const centre = start + p;
          if (metric === "width" || previous !== null) {
            bins[metric === "width" ? 2 * width : centre - previous]++;
            count++;
          }
          previous = centre;
        }
        start = null;
      }
    }
  }
  if (!count) return null;
  function at(rank) {
    let bin = 0;
    while (rank >= bins[bin]) rank -= bins[bin++];
    return bin;
  }
  return (at(Math.floor((count - 1) / 2)) + at(Math.floor(count / 2))) * scale / 4;
}

export function measure(image, study) {
  const results = [];
  function record(name, unit, value, target, tolerance) {
    const pass = value !== null && Math.abs(value - target) <= tolerance;
    results.push({ name, unit, value, target, tolerance, pass });
  }

  const light = new Map();
  for (const [name, region] of Object.entries(study.regions)) {
    const means = regionMeans(image, bounds(region.box, study.size, image));
    light.set(name, means[3]);
    for (const [i, channel] of ["R", "G", "B"].entries()) {
      record(`${name} ${channel}`, "sRGB", means[i], region.target?.[i], region.tolerance);
    }
  }
  for (const [name, ratio] of Object.entries(study.ratios)) {
    const [a, b] = ratio.between.map(region => light.get(region));
    if (a === undefined || b === undefined) throw new Error(`Unknown region in ${name}`);
    record(name, "ratio", a !== null && b > 0 ? a / b : null, ratio.target, ratio.tolerance);
  }
  for (const [name, feature] of Object.entries(study.features)) {
    record(name, "px", featureSize(image, study.size, feature), feature.target, feature.tolerance);
  }
  return results;
}
