import assert from "node:assert/strict";
import test from "node:test";
import { openScenePage, openWebGPUPage } from "../smoke/webgpu-page.mjs";
import { sceneShader } from "../src/scene.js";
import { bedHeight } from "../src/terrain.js";

// Trace a short strip off the reef, then sample fixed points on the bed
// so moving reflections or a displaced view cannot stand in for caustics.
const probe = /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> samples: array<array<vec4f, 64>>;

@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) id: vec3u) {
  initView();
  let row = id.y;
  let z = f32(id.x) * 0.005;
  let pixel = 0.001;
  let miss = vec4f(0, 0, 0, -1);
  // Clear skies give every sample the same direct sun before rock shadows.
  let direct = sunlight(eye().xz, 0.0, pixel);
  if (view.lens.x > 0.0) {
    if (id.x != 0u || row != 0u) { return; }
    // Directly overhead, the film adds reflection without displacing the pebble.
    view.pose.w = 6.99;
    let p = vec2f(view.lens.x, view.pose.w);
    let ray = vec3f(0, -1, 0);
    let ground = sand(p, pixel, 0.0);
    let pebble = debris(p, ray, pixel, ground, direct);
    let bed = pebble.color;
    // The dark patch next to the pebble is its shadow, not another hit.
    let q = vec2f(0.495, p.y);
    let shadow = debris(q, ray, pixel, sand(q, pixel, 0.0), direct);
    let light = rockLight(vec3f(p.x, bedHeight(p), p.y), pixel, direct);
    let sky = waterReflection(ray, shallowNormal(p, pixel), pixel);
    let exposed = mix(bed, atmosphere(-ray), 0.13) * light;
    let covered = mix(bed, sky.rgb, sky.a) * light;
    let sheet = sheetAt(p);
    samples[0][1] = vec4f(sheet.flow.xy, shadow.coverage, pebble.coverage);
    let point = vec3f(p.x, sheet.elevation, p.y);
    let color = strand(ray, point, vec2f(pixel), miss);
    samples[0][0] = vec4f(distance(ground, bed), distance(exposed, covered),
                          distance(color, exposed), distance(color, covered));
    return;
  }
  if (row >= 5u) {
    let p = vec2f(-1.55, select(8.0, 2.0, row == 6u) + z);
    let light = rockLight(vec3f(p.x, bedHeight(p), p.y), pixel, direct);
    let color = submergedSand(vec3f(p, -bedHeight(p)), pixel, direct);
    samples[row][id.x] = vec4f(color.rg, light, caustics(p, pixel, light * direct));
    return;
  }

  let p = vec2f(array(-1.55, -8.0, -15.0, -1.55, -1.55)[row], 8.0 + z);
  let normal = shallowNormal(p, pixel);
  var ray = vec3f(0, -0.8, -0.6);
  var expected = vec3f(0);
  if (row == 0u) {
    let direction = refract(ray, normal, 1.0 / 1.333);
    let path = -bedHeight(p) / (bedHeight(direction.xz) - direction.y);
    expected = submergedSand(vec3f(p + path * direction.xz, path), pixel * (1.0 + path), direct);
  } else if (row == 3u) {
    let tangent = normalize(vec3f(normal.z, 0, -normal.x));
    ray = normalize(select(tangent, -tangent, dot(tangent, sun) > 0.0) - 0.02 * normal);
    expected = skyLight(reflect(ray, normal), pixel);
  } else if (row == 4u) {
    ray = reflect(sun, normal);
    if (ray.y >= 0.0) {
      samples[row][id.x] = vec4f(0);
      return;
    }
  }
  let toSea = eye().y / max(0.000001, -ray.y);
  if (row < 3u) {
    // Move the eye to keep the same viewing angle at each depth.
    let origin = p - ray.xz * toSea;
    view.lens.x = origin.x;
    view.pose.w = origin.y;
  }
  let point = vec3f(p.x, 0, p.y);
  let color = shoreSurface(ray, point, vec2f(pixel), miss, toSea, pixel);
  if (row == 2u) {
    let shallow = strand(ray, point, vec2f(pixel), miss);
    let deep = seaSurface(ray, toSea, pixel, direct);
    // At −15 m in a 7 m/s wind, the blend is seven eighths through the surf band.
    let mixed = mix(shallow, deep, smoothstep(0.0, 1.0, 7.0 / 8.0));
    let separation = distance(deep, shallow);
    let matches = separation > 0.001 && distance(color, mixed) < 0.001 * separation;
    samples[7][id.x] = vec4f(shallow, select(0.0, 1.0, matches));
  }
  samples[row][id.x] = vec4f(color, distance(color, expected));
}
`;

test("Shallows refract sand and focus sunlight outside rock shadows", { timeout: 60_000 }, async (t) => {
  const page = await openWebGPUPage(t);
  await page.route("http://localhost/", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("http://localhost/");
  const x = -18;
  const z = 4;
  const bed = Array.from({ length: 112 }, (_, i) => bedHeight(x + i * 0.2, z));
  const [first, next, before, during] = await page.evaluate(async ({ code, x, z, bed }) => {
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    const module = device.createShaderModule({ code });
    const size = 8 * 64 * 4 * Float32Array.BYTES_PER_ELEMENT;
    const view = device.createBuffer({
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const weather = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const output = device.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const readback = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const width = bed.length;
    const height = 40;
    const size2d = [width, height];
    function field(format) {
      return device.createTexture({
        size: size2d, format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
    }
    const terrain = field("r16float");
    const flow = field("rgba16float");
    const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
    const heights = Float16Array.from({ length: width * height }, (_, i) => bed[i % width]);
    device.queue.writeTexture({ texture: terrain }, heights, { bytesPerRow: width * 2 }, size2d);
    async function camera(eyeX, eyeZ, seed) {
      const pipeline = await device.createComputePipelineAsync({
        layout: "auto",
        compute: { module, entryPoint: "probe", constants: { eyeX, lensScale: 1.5 } },
      });
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: view } },
          { binding: 1, resource: { buffer: output } },
          { binding: 2, resource: flow.createView() },
          { binding: 3, resource: sampler },
          { binding: 4, resource: terrain.createView() },
          { binding: 5, resource: { buffer: weather } },
        ],
      });
      return { pipeline, group, eyeZ, seed };
    }
    async function sample({ pipeline, group, eyeZ, seed }, time, level = 0) {
      // A level surface isolates refraction from wave slopes and breaking.
      const water = new Float16Array(4 * width * height);
      heights.forEach((base, i) => { water[4 * i] = Math.max(0, level - base); });
      device.queue.writeTexture({ texture: flow }, water, { bytesPerRow: width * 8 }, size2d);
      const wind = 7;
      device.queue.writeBuffer(
        view,
        0,
        new Float32Array([
          1920, 1080, time, seed.codePointAt(0),
          0, 0, 0.24, eyeZ,
          0, 0, x, z,
          wind, 0, 0, 2, // shore, high quality
        ]),
      );
      device.queue.writeBuffer(weather, 0, new Float32Array([0, 0, time * wind, 0]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(1, 7);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, readback, 0, size);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const values = new Float32Array(readback.getMappedRange());
      const rows = Array.from({ length: 8 }, (_, row) =>
        Array.from({ length: 64 }, (_, i) => {
          const offset = 4 * (row * 64 + i);
          return Array.from(values.subarray(offset, offset + 4));
        }),
      );
      readback.unmap();
      return rows;
    }
    const reef = await camera(-1.55, 8, "1");
    const wash = await camera(0.549, 6.99, "0");
    const pebble = async (time, level) => (await sample(wash, time, level))[0].slice(0, 2).flat();
    return [await sample(reef, 12), await sample(reef, 12.5), await pebble(9, 0), await pebble(12, 0.065)];
  }, { code: sceneShader + probe, x, z, bed });

  assert.ok([first, next, before, during].flat(Infinity).every(Number.isFinite));
  assert.deepEqual(before.slice(6), [0, 1], "only the pebble covers the sand");
  assert.ok(before[0] > 0.4, "the pebble stands out from the bare sand");
  assert.ok(during[1] > 0.05, "the film changes the reflection over the pebble");
  assert.ok(before[2] < 0.001, "the pebble is exposed at 9 seconds");
  assert.ok(during[3] < 0.001, "the pebble shows through clear wash at 12 seconds");

  const [sand, green, blue, sky, sun, lit, shade, blend] = first;
  // Foam can hide individual samples along the strip.
  const most = (row, matches) => row.filter(matches).length > row.length / 2;
  assert.ok(
    most(sand, ([r, g, b, error]) => r > g && g > b && error < 0.04),
    "looking down shows warm sand at the refracted bed position",
  );
  assert.ok(most(green, ([r, g, b]) => g > r && g > b), "green in deeper water");
  assert.ok(most(blue, ([r, g, b]) => b > g && g > r), "blue offshore");
  assert.ok(most(blend, ([r, g, b]) => b > g && g > r), "blue beneath the offshore blend");
  assert.ok(most(blend, ([, , , matches]) => matches === 1), "offshore blend at −15 m");
  assert.ok(most(sky, ([, , , error]) => error < 0.15), "grazing rays show the reflected sky");
  assert.ok(most(sun, ([r]) => r > 1.05), "bright solar glints at the mirror angle");

  const [, , , , , laterLit, laterShade] = next;
  assert.ok(lit.every(([, , light]) => light > 0.99), "clear of the reef shadow");
  const moving = lit.filter(([r, , , focus], i) => {
    const [laterR, , , laterFocus] = laterLit[i];
    return Math.abs(focus - laterFocus) > 0.3 && (r - laterR) * (focus - laterFocus) > 0.04;
  });
  assert.ok(moving.length > 8, "moving ridges brighten and dim the sunlit bed");
  assert.ok(
    shade.every(([, , light, focus]) => light < 0.56 && focus === 0),
    "no caustics behind the reef",
  );
  assert.deepEqual(laterShade, shade, "shadowed sand stays still as the ripples move");
});

test("The moving swash exposes the pebble and covers it with a clear film", async (t) => {
  const page = await openScenePage(t, { width: 96, height: 64 });
  // Reuse the actual textures, sampler and uniforms bound by the renderer.
  await page.addInitScript(() => {
    const create = GPUDevice.prototype.createBindGroup;
    GPUDevice.prototype.createBindGroup = function (descriptor) {
      window.shoreBindings = { device: this, entries: descriptor.entries };
      GPUDevice.prototype.createBindGroup = create;
      return create.call(this, descriptor);
    };
  });
  async function pebble(time) {
    await page.goto(`/index.html?t=${time}&seed=0&wind=1.5&direction=30&tier=high`);
    await page.waitForFunction(() => window.beachReady);
    return page.evaluate(async (code) => {
      const { device, entries } = window.shoreBindings;
      const pipeline = await device.createComputePipelineAsync({
        layout: "auto",
        compute: {
          module: device.createShaderModule({ code }),
          entryPoint: "probe",
          constants: { eyeX: 0.549, lensScale: 1.5 },
        },
      });
      const output = device.createBuffer({
        size: 8 * 64 * 16,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [...entries, { binding: 1, resource: { buffer: output } }],
      });
      const readback = device.createBuffer({
        size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, readback, 0, readback.size);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const result = Array.from(new Float32Array(readback.getMappedRange()));
      readback.unmap();
      return result;
    }, sceneShader + probe);
  }

  const [contrast, , exposedError, , dryDepth, , shadow, hit] = await pebble(0);
  const [, reflection, , coveredError, depth, vx] = await pebble(8);
  assert.deepEqual([shadow, hit], [0, 1], "only the pebble covers the sand");
  assert.equal(dryDepth, 0);
  assert.ok(contrast > 0.4 && exposedError < 0.001, "the pebble is exposed");
  assert.ok(depth > 0.01 && depth < 0.04 && vx < 0, "a thin sheet drains over the pebble");
  assert.ok(reflection > 0.05 && coveredError < 0.001, "the pebble shows through clear wash");
});
