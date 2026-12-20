import assert from "node:assert/strict";
import test from "node:test";
import { openScenePage } from "../smoke/webgpu-page.mjs";
import { sceneShader } from "../src/scene.js";

// Hold the exposed patch and footprint fixed. Only the viewing angle changes
// between looking straight down, toward clear sky and toward the low sun.
const probe = /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> colours: array<vec4f, 5>;

@compute @workgroup_size(5)
fn probe(@builtin(local_invocation_index) i: u32) {
  initView();
  // Look down at the same pebble shadow with and without the wash.
  // Slide the grid past the patch for a dry control at the same time.
  if (i == 4u) { view.lens.z = 10.0; }
  let p = select(vec2f(3.4, -0.2), vec2f(3.435, -1.24), i >= 3u);
  let point = vec3f(p.x, bedHeight(p), p.y);
  let rays = array(vec3f(0, -1, 0), normalize(vec3f(0, -0.2, -1)),
                   reflect(sun, normalize(vec3f(-0.055, 1, 0))));
  let ray = rays[select(i, 0u, i >= 3u)];
  let colour = strand(ray, point, vec2f(0.002), vec4f(0, 0, 0, -1));
  let sheet = sheetAt(p);
  colours[i] = vec4f(colour, sandWetness(sheet));
  if (i >= 3u) { colours[i].b = sheet.flow.x; }
}
`;

test("backwash leaves dark grains and a sky and sun reflection that drains away", async (t) => {
  const page = await openScenePage(t, { width: 96, height: 64 });
  await page.addInitScript(() => {
    const create = GPUDevice.prototype.createBindGroup;
    GPUDevice.prototype.createBindGroup = function (descriptor) {
      window.shoreBindings = { device: this, entries: descriptor.entries };
      GPUDevice.prototype.createBindGroup = create;
      return create.call(this, descriptor);
    };
  });

  async function sample(time) {
    await page.goto(`/index.html?t=${time}&seed=1`);
    await page.waitForFunction(() => window.beachReady);
    const { pixels, depth, wetness } = await page.evaluate(async (code) => {
      const { device, entries } = window.shoreBindings;
      const pipeline = await device.createComputePipelineAsync({
        layout: "auto",
        compute: { module: device.createShaderModule({ code }), entryPoint: "probe" },
      });
      const size = 5 * 16;
      const output = device.createBuffer({
        size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      const readback = device.createBuffer({
        size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [...entries, { binding: 1, resource: { buffer: output } }],
      }));
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, readback, 0, size);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const pixels = Array.from(new Float32Array(readback.getMappedRange()));
      readback.unmap();

      const { x, z, spacing, width, wetness, data } = window.beachSwash;
      const i = Math.round((3.4 - x) / spacing) + width * Math.round((-0.2 - z) / spacing);
      return { pixels, depth: data[4 * i], wetness: Math.f16round(wetness[i]) };
    }, sceneShader + probe);

    assert.ok(depth < 0.004, "the wash has retreated past the sample");
    assert.equal(pixels[3], wetness, "the film matches the solver at this cell");
    return pixels;
  }

  const fresh = await sample(7);
  const dry = await sample(11.5);
  const [shadow, , depth, wet, control, , , controlWet] = fresh.slice(12);
  assert.ok(depth < 0.004 && wet > 0.8, "the shadowed patch is exposed and wet");
  assert.equal(controlWet, 0);
  assert.ok(shadow < control * 0.8, "the film darkens sand in a pebble's shadow");

  assert.ok(fresh[3] > 0 && fresh[3] < 1);
  assert.equal(dry[3], 0);
  assert.ok(fresh[0] < dry[0] * 0.8, "darkened grains from above");
  assert.ok(fresh[6] > 1.5 * dry[6] && fresh[6] > 2 * fresh[2], "blue sky in the film");
  assert.ok(fresh[8] > fresh[4] + 0.25, "sun glints above the sky reflection");
  assert.ok(Math.abs(dry[8] - dry[4]) < 0.01, "the glint disappears on dry sand");
});
