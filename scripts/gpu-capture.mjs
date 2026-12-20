#!/usr/bin/env node
// Full-size frames from a real GPU (WebGPU in a desktop browser on this machine's graphics card).
//
//   node scripts/gpu-capture.mjs [--out DIR] [--ready EXPR] [--timeout S] PATH@WxH [PATH@WxH ...]
//   e.g. node scripts/gpu-capture.mjs --out shots "/index.html?t=12&seed=1@1920x1080" "/index.html?t=12@390x844"
//
// Works where the machine runs a GPU capture service (GPU_CAPTURE is set): the request goes into .gpu-capture/ in
// this checkout, the service serves this checkout's files to the GPU browser, and the frames come back there. It
// prints one JSON line: {adapter, shots: [{path, width, height, file, ms, console}]}; console holds the page's errors
// and warnings. Without the service it exits 3 and says so (CI has no GPU: its render check runs on SwiftShader).
import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync, copyFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const out = opt("--out", null), ready = opt("--ready", null), timeout = Number(opt("--timeout", 120));
if (!process.env.GPU_CAPTURE) { console.error("gpu-capture: no GPU capture service on this machine (GPU_CAPTURE is unset)"); process.exit(3); }
if (!args.length) { console.error("usage: gpu-capture.mjs [--out DIR] [--ready EXPR] [--timeout S] PATH@WxH ..."); process.exit(2); }
const shots = args.map((a) => { const m = /^(.*)@(\d+)x(\d+)$/.exec(a); if (!m) { console.error(`not PATH@WxH: ${a}`); process.exit(2); } return { path: m[1], width: +m[2], height: +m[3], ...(ready ? { ready } : {}), timeout }; });
const spool = resolve(".gpu-capture"); mkdirSync(spool, { recursive: true });
const id = randomUUID().slice(0, 12), result = join(spool, `${id}.result.json`);
const got = new Promise((done) => { const w = watch(spool, () => { if (existsSync(result)) { w.close(); done(); } }); if (existsSync(result)) { w.close(); done(); } });
writeFileSync(join(spool, `.${id}.tmp`), JSON.stringify({ shots })); renameSync(join(spool, `.${id}.tmp`), join(spool, `${id}.request.json`));
await got;
const r = JSON.parse(readFileSync(result, "utf8"));
if (r.error) { console.error(`gpu-capture: ${r.error}`); process.exit(1); }
if (out) { mkdirSync(out, { recursive: true }); r.shots.forEach((s, k) => { const f = join(out, `${String(k).padStart(2, "0")}-${s.width}x${s.height}.png`); copyFileSync(s.file, f); s.file = f; }); }
console.log(JSON.stringify(r));
