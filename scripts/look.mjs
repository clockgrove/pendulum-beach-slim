#!/usr/bin/env node
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import studies from "../docs/look.json" with { type: "json" };
import { measure, readImage, writePair } from "./look-metrics.mjs";

function checkOutput(output, inputs) {
  if (!/\.png$/i.test(output)) throw new Error("Output must be a .png file");
  const dest = statSync(output, { throwIfNoEntry: false, bigint: true });
  if (!dest) return;
  for (const path of inputs) {
    const source = statSync(path, { bigint: true });
    if (source.dev === dest.dev && source.ino === dest.ino) {
      throw new Error(`Cannot overwrite input ${path}`);
    }
  }
}

async function main(args) {
  const [command, name, path, output] = args;
  const valid = (command === "measure" && args.length === 3) || (command === "pair" && args.length === 4);
  if (!valid) {
    throw new Error("usage: node scripts/look.mjs measure STUDY FRAME.png | pair STUDY FRAME.png OUT.png");
  }
  if (!Object.hasOwn(studies, name)) throw new Error(`Unknown study: ${name}`);
  const study = studies[name];
  const frame = await readImage(path, "png");
  if (command === "pair") {
    const photo = fileURLToPath(new URL(`../reference/${name}.jpg`, import.meta.url));
    checkOutput(output, [photo, path]);
    await writePair(await readImage(photo, "jpeg"), frame, output);
    return;
  }

  console.log(`${name} · ${study.owner}`);
  for (const row of measure(frame, study)) {
    const reading = row.value === null ? "missing" : Number(row.value.toFixed(4));
    console.log(`${row.pass ? "PASS" : "MISS"}  ${row.name.padEnd(24)}  ${row.unit.padEnd(5)}  ` +
      `target ${row.target} ± ${row.tolerance}  frame ${reading}`);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`look: ${error.message}`);
  process.exitCode = 2;
}
