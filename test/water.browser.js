import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { globSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { frameBytes, scene } from "../src/scene.js";
import { rocksNear } from "../src/terrain.js";

// Sample the real shader before foam, dither and display clamping. The two
// transects run across open sand and the shadow behind the first outcrop.
const probes = scene + /* wgsl */ `
@group(0) @binding(2) var<storage,read_write> samples: array<vec4f>;

fn strip(x: f32, z: f32) -> f32 {
  let q = vec3f(x,bed(vec2f(x,z)),z);
  return focus(q,-q.y,.0005,directSun(rockLight(q,-1)));
}

// Compare the composed sheet to a plain, unfocused sand bed. A large
// footprint gives the depth probes a flat interface and filters out focus.
// The other rows resolve the moving shadow transect and a 1 mm film.
fn sheetProbe(row: u32, i: u32) {
  let up = vec3f(0,1,0);
  var surface = vec3f(-.96+(f32(i)-32.)*.004,0.,7.85);
  var ray = -up;
  var footprint = .0005;
  if (row==1u) {
    if (i>=3u) { return; }
    surface = vec3f(array(-.96,-3.8,-8.9)[i],0.,1.85);
    ray = vec3f(0.,-.6,.8);
    footprint = 1.;
  } else if (row==3u) {
    let p = vec2f(-.56+f32(i)*.01,4.);
    surface = vec3f(p.x,bed(p)+.001,p.y);
    ray = vec3f(.6,-.8,0.);
  }
  if (row==4u) {
    // Vary the water depth over one pebble shadow, crossing bright threads.
    let p = vec2f(.537,4.096);
    surface = vec3f(p.x,bed(p)+.01+f32(i)*.0005,p.y);
  }
  let slope = ripples(surface.xz+vec2f(0,frame.seed*7.31),max(.003,footprint))*.57;
  let n = normalize(vec3f(-slope.x,1.,-slope.y));
  // Reverse Snell's law to keep the transmitted ray vertical over the pebble shadow.
  if (row==4u) { ray = -refract(up,-n,1.333); }
  let actual = shallow(surface,ray,footprint);
  let bent = refract(ray,n,1./1.333);
  let path = sandDistance(surface,bent);
  let q = surface+path*bent;
  let light = rockLight(q,-1);
  let index = 9u+row*64u+i;
  if (row==2u && frame.clouds==2.) {
    samples[index] = vec4f(actual,light);
    return;
  }
  let shade = mix(light,1.,frame.day*.64);
  let sandColor = sand(q.xz,1.,vec3f(0.),footprint,shade,true);
  let diffuse = frame.day*(1.-smoothstep(0.,.023,surface.y-q.y));
  var base = sandColor;
  if (row==4u) {
    let dist = distance(vec3f(frame.across,frame.eye,frame.along),surface)+path;
    base = scatter(q,bent,dist,dist/focal(),sandColor,shade).rgb;
  }
  let plain = base+diffuse*vec3f(.075,.093,.16)*shade;
  let expected = interfaceLight(ray,n,column(plain,path),directSun(light));
  if (row==1u) {
    samples[index] = vec4f(actual,distance(actual,expected));
  } else if (row==4u) {
    let unblocked = focus(q,surface.y-q.y,footprint,1.);
    samples[index] = vec4f(distance(actual,expected),base.r/sandColor.r,unblocked,light);
  } else {
    samples[index] = vec4f(actual-expected,directSun(light));
  }
}

@compute @workgroup_size(64) fn probe(@builtin(local_invocation_index) i: u32,
                                     @builtin(workgroup_id) group: vec3u) {
  sun = sunlight();
  if (group.x>0u) { sheetProbe(group.x,i); return; }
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

async function run(code, rock, frameBytes) {
  // Use Chromium's software adapter even on runners without a system Vulkan driver.
  const adapter = await navigator.gpu.requestAdapter({ forceFallbackAdapter: true });
  if (!adapter) throw new Error("WebGPU could not provide a SwiftShader adapter");
  const device = await adapter.requestDevice();
  const module = device.createShaderModule({ code });
  const pipeline = await device.createComputePipelineAsync({
    layout: "auto", compute: { module, entryPoint: "probe" },
  });
  const size = (9 + 5 * 64) * 16;
  const buffer = (size, usage) => device.createBuffer({ size, usage });
  const frame = buffer(frameBytes, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const rocks = buffer(32, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
  device.queue.writeBuffer(rocks, 0, new Float32Array(rock));
  const output = buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
  const read = buffer(size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [frame, rocks, output].map((buffer, binding) => ({ binding, resource: { buffer } })),
  });
  const rows = [];
  for (const [time, count, clouds = 0] of [[12, 1], [12.2, 1], [12, 0], [12.2, 0], [1.7, 0], [12, 1, 2], [12, 0, 2]]) {
    const pebble = time === 1.7;
    device.queue.writeBuffer(frame, 0, new Float32Array([
      320, 180, time, 1, 0, 0, .22, 4, -.96, 1, 0, 0,
      6, .14, 144, 68, pebble ? .537 : -.96, 1, pebble ? 0 : .55, count,
      0, pebble ? .072 : .22, pebble ? 1 : -1, 1,
      1, clouds, time * 6, 0,
    ]));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(pebble ? 5 : 4);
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
        (${run})(${JSON.stringify(probes)},${JSON.stringify(rock)},${frameBytes})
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
    "--enable-features=Vulkan", "--disable-vulkan-surface",
    "--enable-logging=stderr", "http://127.0.0.1:" + server.address().port,
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let log = "";
  browser.stderr.on("data", data => { log = (log + data).slice(-4000); });
  browser.on("error", result.reject);
  browser.on("exit", code => result.reject(new Error("Browser exited " + code + "\n" + log)));
  t.after(async () => {
    if (browser.kill()) await once(browser, "exit");
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  });

  const response = await result.promise;
  assert.ok(response.startsWith("["), response + "\n" + log);
  const [a, b, litA, litB, pebble, greyRock, greyOpen] = JSON.parse(response);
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
  const strip = (values, channel, row = 0) => {
    const start = (9 + row * 64) * 4;
    return values.slice(start, start + 64 * 4).filter((_, i) => i % 4 === channel);
  };
  for (const frame of [a, b]) {
    assert.ok(Math.max(...strip(frame, 0)) > .25, "sunlit threads");
    assert.deepEqual(strip(frame, 1), Array(64).fill(0), "no focused light in the rock shadow");
  }
  assert.notDeepEqual(strip(a, 0), strip(b, 0), "moving light on fixed sand");
  assert.notDeepEqual(strip(a, 2), strip(b, 2), "moving surface");

  const [red, green, blue, error] = [0, 1, 2, 3].map(c => strip(a, c, 1).slice(0, 3));
  assert.ok(Math.max(...error) < .002, "oblique views match the refracted bed through the column");
  assert.ok(red[0] > green[0] && green[0] > blue[0], "sand through a short oblique path");
  assert.ok(green[1] > Math.max(red[1], blue[1]), "green through the middle column");
  assert.ok(blue[2] > Math.max(red[2], green[2]), "blue through the deep column");

  for (const [shadow, lit] of [[a, litA], [b, litB]]) {
    assert.deepEqual(strip(shadow, 3, 2), Array(64).fill(0), "refracted points behind the rock");
    assert.deepEqual(strip(lit, 3, 2), Array(64).fill(1), "same points with rock removed");
    for (const channel of [0, 1, 2]) {
      const excess = strip(shadow, channel, 2);
      assert.ok(Math.max(...excess.map(Math.abs)) < .002, "only unfocused bed light in shadow");
    }
    assert.ok(Math.max(...strip(lit, 0, 2)) > .1, "focused light reaches the visible bed");
  }
  assert.ok(Math.max(...strip(greyRock, 3, 2)) < 1, "rock still blocks the sun direction");
  assert.deepEqual(strip(greyOpen, 3, 2), Array(64).fill(1), "unobstructed overcast transect");
  for (const channel of [0, 1, 2]) {
    assert.deepEqual(strip(greyRock, channel, 2), strip(greyOpen, channel, 2),
      "overcast light leaves no directional rock shadow on submerged sand");
  }
  assert.deepEqual(strip(pebble, 3, 4), Array(64).fill(1), "no outcrop at the pebble shadow");
  assert.ok(Math.max(...strip(pebble, 1, 4)) <= .491, "sand in full pebble shadow");
  assert.ok(Math.max(...strip(pebble, 2, 4)) > .25, "bright thread would cross the shadow");
  const leak = Math.max(...strip(pebble, 0, 4));
  assert.ok(leak < .002, "only unfocused bed light in pebble shadow, excess " + leak);
  assert.notDeepEqual(strip(litA, 0, 2), strip(litB, 0, 2), "visible threads move");
  assert.ok(Math.max(...strip(a, 0, 3).map(Math.abs)) > .1, "scatter remains visible under a thin film");
});
