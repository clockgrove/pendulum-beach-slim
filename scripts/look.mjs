#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { measure } from "./look-metrics.mjs";

const maxPixels = 40_000_000;

async function openImage(path, format) {
  const image = sharp(path, { limitInputPixels: maxPixels });
  const info = await image.metadata();
  if (info.format !== format) throw new Error(`expected ${format}: ${path}`);
  return { image, width: info.width, height: info.height };
}

async function compare(study, frame, output) {
  if (!/\.png$/i.test(output)) throw new Error("output must be a PNG path");
  const path = fileURLToPath(new URL(`../reference/${study.reference}`, import.meta.url));
  const photo = await openImage(path, "jpeg");
  if (photo.width !== study.width || photo.height !== study.height) {
    throw new Error("reference dimensions differ from study");
  }
  const width = photo.width + frame.width;
  const height = Math.max(photo.height, frame.height);
  if (width * height > 2 * maxPixels) throw new Error("comparison exceeds pixel limit");

  // Copy straight RGBA rows to preserve even translucent pixels exactly.
  const pixels = Buffer.alloc(width * height * 4);
  let offset = 0;
  for (const source of [photo, frame]) {
    const data = await source.image.ensureAlpha().raw().toBuffer();
    const stride = source.width * 4;
    for (let y = 0; y < source.height; y++) {
      data.copy(pixels, (y * width + offset) * 4, y * stride, (y + 1) * stride);
    }
    offset += source.width;
  }
  const png = await sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer();
  await writeFile(output, png, { flag: "wx" });
}

async function main([command, name, input, ...args]) {
  const expected = command === "measure" ? 0 : command === "compare" ? 1 : -1;
  if (!name || !input || args.length !== expected) {
    throw new Error("usage: look.mjs measure STUDY FRAME.png | look.mjs compare STUDY FRAME.png OUT.png");
  }
  const studies = JSON.parse(await readFile(new URL("../docs/look.json", import.meta.url), "utf8"));
  if (!Object.hasOwn(studies, name)) throw new Error(`unknown study: ${name}`);
  const study = studies[name];
  const frame = await openImage(input, "png");
  if (command === "compare") return compare(study, frame, args[0]);

  const data = await frame.image.flatten({ background: "black" }).raw().toBuffer();
  const rows = measure(study, { data, width: frame.width, height: frame.height });
  console.log(`${name} (${study.owner})`);
  for (const { name, pass, target, tolerance, value } of rows) {
    const actual = value === null ? "missing" : JSON.stringify(value);
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}  target ${JSON.stringify(target)}  tolerance ${tolerance}  frame ${actual}`);
  }
  if (rows.some(row => !row.pass)) process.exitCode = 1;
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`look: ${error.message}`);
  process.exitCode = 2;
}
