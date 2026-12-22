import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { globSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { scene } from "../src/scene.js";
import { rocksNear } from "../src/terrain.js";

// Sample the real shader before foam, dither and display clamping. The two
// transects run across open sand and the shadow behind the first outcrop.
const probes = scene + /* wgsl */ `
@group(0) @binding(2) var<storage,read_write> samples: array<vec4f>;

fn strip(x: f32, z: f32) -> f32 {
  let q = vec3f(x,bed(vec2f(x,z)),z);
  return focus(q,-q.y,.0005,rockLight(q,-1));
}

@compute @workgroup_size(64) fn probe(@builtin(local_invocation_index) i: u32) {
  sun = sunlight();
  if (i==0u) {
    let up = vec3f(0,1,0);
    let bent = transmitted(vec3f(.8,-.6,0),up);
    let sandColor = vec3f(.55,.46,.39);
    let low = normalize(vec3f(1.,-.001,0.));
    let mirror = reflect(sun,up);
    samples[0] = vec4f(bent,reflectance(-up,up));
    samples[1] = vec4f(interfaceLight(-up,up,sandColor,1.),reflectance(low,up));
    samples[2] = vec4f(interfaceLight(low,up,sandColor,1.),interfaceLight(mirror,up,sandColor,1.).x);
    samples[3] = vec4f(sky(reflect(low,up),.01),interfaceLight(mirror,up,sandColor,0.).x);
    samples[4] = vec4f(column(sandColor,.001),0.);
    samples[5] = vec4f(column(sandColor,.24),0.);
    samples[6] = vec4f(column(sandColor,.55),0.);
    let surface = vec3f(-.96,0.,1.85);
    samples[7] = vec4f(shallow(surface,-up,.0005),0.);
    // An unresolved footprint filters out the short surface waves.
    samples[8] = vec4f(shallow(surface,low,1.),0.);
  }
  let x = -.96+(f32(i)-32.)*.004;
  samples[9u+i] = vec4f(strip(x,1.85),strip(x,7.85),ripples(vec2f(x,1.85),.012));
}
`;

async function run(code, rock) {
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  const module = device.createShaderModule({ code });
  const pipeline = await device.createComputePipelineAsync({
    layout: "auto", compute: { module, entryPoint: "probe" },
  });
  const size = (9 + 64) * 16;
  const buffer = (size, usage) => device.createBuffer({ size, usage });
  const frame = buffer(96, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const rocks = buffer(32, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
  device.queue.writeBuffer(rocks, 0, new Float32Array(rock));
  const output = buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
  const read = buffer(size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [frame, rocks, output].map((buffer, binding) => ({ binding, resource: { buffer } })),
  });
  const rows = [];
  for (const time of [12, 12.2]) {
    device.queue.writeBuffer(frame, 0, new Float32Array([
      320, 180, time, 1, 0, 0, .22, 4, -.96, 1, 0, 0,
      6, .14, 144, 68, -.96, 1, .55, 1, 0, .22, -1, 1,
    ]));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(output, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    rows.push(Array.from(new Float32Array(read.getMappedRange())));
    read.unmap();
  }
  return rows;
}

test("WebGPU bends bed rays, reflects sky and sun, and moves caustics only in light", { timeout: 60000 }, async t => {
  const result = Promise.withResolvers();
  const r = rocksNear(4)[0];
  const rock = [r.x, r.base + .36*r.height, r.z, r.height, r.rx, .64*r.height, r.rz, 0];
  const server = createServer(async (req, res) => {
    if (req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      res.end();
      result.resolve(body);
    } else {
      res.setHeader("content-type", "text/html");
      res.end(`<!doctype html><script>
        (${run})(${JSON.stringify(probes)},${JSON.stringify(rock)})
          .then(JSON.stringify, error => error.stack || error.message)
          .then(body => fetch("/", { method: "POST", body }))
      </script>`);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const installed = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const shell = installed && globSync(installed + "/chromium_headless_shell-*/**/chrome-headless-shell")[0];
  const profile = await mkdtemp(tmpdir() + "/water-");
  const browser = spawn(process.env.CHROME_BIN || shell || "google-chrome", [
    "--user-data-dir=" + profile, "--headless", "--no-sandbox", "--enable-unsafe-webgpu",
    "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--use-vulkan=swiftshader",
    "--enable-features=Vulkan", "--disable-vulkan-surface", "http://127.0.0.1:" + server.address().port,
  ], { stdio: "ignore" });
  browser.on("error", result.reject);
  browser.on("exit", code => result.reject(new Error("Browser exited " + code)));
  t.after(async () => {
    if (browser.kill()) await once(browser, "exit");
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  });

  const response = await result.promise;
  assert.ok(response.startsWith("["), response);
  const [a, b] = JSON.parse(response);
  const close = (v, expected, tolerance) => assert.ok(Math.abs(v - expected) < tolerance, v + " vs " + expected);
  close(a[0], .8 / 1.333, .0001);
  close(a[1], -Math.sqrt(1 - (.8 / 1.333) ** 2), .0001);
  close(a[3], .0204, .0001);
  assert.ok(a[7] > .99, "grazing reflectance");
  for (const [i, sand] of [.55, .46, .39].entries()) {
    close(a[4+i], sand, .015);
    close(a[8+i], a[12+i], .005);
    close(a[16+i], sand, .002);
    close(a[32+i], a[12+i], .005);
  }
  assert.ok(a[28] > a[30] && a[28] < a[32], "sand visible through the sheet when looking down");
  assert.ok(a[11] > a[15] + 1, "reflected solar highlight");
  assert.ok(a[21] > Math.max(a[20], a[22]), "green shallows");
  assert.ok(a[26] > Math.max(a[24], a[25]), "blue at depth");
  const strip = (values, channel) => values.slice(36).filter((_, i) => i % 4 === channel);
  for (const frame of [a, b]) {
    assert.ok(Math.max(...strip(frame, 0)) > .25, "sunlit threads");
    assert.deepEqual(strip(frame, 1), Array(64).fill(0), "no focused light in the rock shadow");
  }
  assert.notDeepEqual(strip(a, 0), strip(b, 0), "moving light on fixed sand");
  assert.notDeepEqual(strip(a, 2), strip(b, 2), "moving surface");
});
