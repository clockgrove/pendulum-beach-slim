import assert from "node:assert/strict";

export function cell({ width, x, z, spacing }, px, pz) {
  return Math.round((px - x) / spacing) + width * Math.round((pz - z) / spacing);
}

export function edge({ x, z, spacing, width, data }, pz, interpolate = false) {
  const start = width * Math.round((pz - z) / spacing);
  for (let i = width - 1; i >= 0; i--) {
    const j = 4 * (start + i);
    if (!(data[j] > 0.005)) continue;
    // In calm water the 5 mm contour moves less than a whole cell.
    const fraction = interpolate && i < width - 1 ? (data[j] - 0.005) / (data[j] - data[j + 4]) : 0;
    return x + (i + fraction) * spacing;
  }
  assert.fail("missing waterline");
}
