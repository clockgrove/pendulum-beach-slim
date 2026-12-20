import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { openScenePage } from "../smoke/webgpu-page.mjs";
import { sceneShader } from "../src/scene.js";

test("crouched surf opens into lace and leaves a fading line on the same sand", async (t) => {
  const width = 320;
  const height = 180;
  const page = await openScenePage(t, { width, height });
  async function render(seconds) {
    await page.goto(`/index.html?study=foam-cycle&clouds=overcast&seed=1&t=${seconds}`);
    await page.waitForFunction(() => window.beachReady);
    const rgb = await sharp(await page.screenshot()).removeAlpha().raw().toBuffer();
    // Overcast light isolates the blue-white bubbles from sun glints and warm shells.
    const white = new Set();
    let sum = 0;
    let span = 0;
    for (let x = 0; x < width; x++) {
      let start;
      let end;
      for (let y = 10; y < height; y++) {
        const i = y * width + x;
        if (rgb[3 * i + 1] < 168 || rgb[3 * i + 2] < rgb[3 * i] + 5) continue;
        white.add(i);
        sum += y;
        start ??= y;
        end = y;
      }
      if (start !== undefined) span += end - start + 1;
    }
    // Count holes inside the moving band, excluding bare sand beyond it.
    return { white, row: sum / white.size, openings: 1 - white.size / span };
  }

  const fresh = await render(1.8);
  const lace = await render(3);
  assert.ok(fresh.white.size > 10 * width && fresh.openings < 0.25);
  assert.ok(lace.row > fresh.row + 30 && lace.openings > fresh.openings + 0.06);

  const stranded = await render(6);
  const faded = await render(7.5);
  assert.ok(stranded.row > lace.row + 25 && stranded.white.size > 5 * width);
  assert.ok(faded.white.size > width && faded.white.size < 0.8 * stranded.white.size);
  assert.ok(faded.white.intersection(stranded.white).size > 0.9 * faded.white.size);
});

test("frozen offshore sound can read and reuse the solved swash on demand", async (t) => {
  const page = await openScenePage(t, { width: 128, height: 72 });
  for (const walk of [[], [1], [4, -1]]) {
    await page.goto("/index.html?view=windy-sea&t=1&wind=22&seed=1");
    await page.waitForFunction(() => window.beachReady);
    const sound = await page.evaluate(async (walk) => {
      const { createSwash } = await import("/src/swash.js");
      const { frame } = createSwash({ wind: 22, seed: 49 });
      const expected = frame(1);
      let z = 0;
      for (const steps of walk) {
        const button = document.querySelector(steps > 0 ? "#forward" : "#back");
        for (let i = 0; i < Math.abs(steps); i++) button.click();
        await new Promise(requestAnimationFrame);
        z += steps * 0.5;
        frame(1, z, true);
      }
      const field = window.beachSwash;
      const matches = ["data", "bed", "history"].every((key) =>
        field[key].length === expected[key].length &&
        field[key].every((value, i) => value === expected[key][i]));
      return {
        matches,
        reused: window.beachSwash === field,
        inflow: field.inflow === expected.inflow,
        origin: field.z === expected.z,
      };
    }, walk);
    assert.deepEqual(sound, { matches: true, reused: true, inflow: true, origin: true });
  }
});

const depositProbe = /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> coverage: array<f32, 3>;

@compute @workgroup_size(3)
fn probe(@builtin(local_invocation_index) i: u32) {
  view.lens.zw = uniforms.swash.zw;
  // The filtered reach used to cross the bare sand at x = 2.293 m.
  let p = vec2f(array(1.382, 2.293, 3.376)[i], 7.0);
  history = sampleHistory(p, false);
  coverage[i] = strandedFoam(p, 0.002);
}
`;

test("successive retreats shade distinct foam lines with bare sand between them", async (t) => {
  const page = await openScenePage(t, { width: 96, height: 64 });
  await page.route("/", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("/");
  const [inner, gap, outer] = await page.evaluate(async (code) => {
    const { createSwash } = await import("/src/swash.js");
    const { frame } = createSwash();
    frame(11);
    frame(13);
    const { x, z, width, height, history, data } = frame(15);
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: { module: device.createShaderModule({ code }), entryPoint: "probe" },
    });
    const view = device.createBuffer({
      size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(view, 0, new Float32Array([96, 64, 15, 49, 0, 0, 0, 0, 0, 0, x, z]));
    function field(values) {
      const texture = device.createTexture({
        size: [width, height], format: "rgba16float",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      device.queue.writeTexture({ texture }, new Float16Array(values), { bytesPerRow: width * 8 }, [width, height]);
      return texture.createView();
    }
    const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
    const size = 3 * 4;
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
      entries: [
        { binding: 0, resource: { buffer: view } },
        { binding: 1, resource: { buffer: output } },
        { binding: 2, resource: field(data) },
        { binding: 3, resource: sampler },
      ],
    }));
    pass.setBindGroup(1, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(1),
      entries: [{ binding: 0, resource: field(history) }],
    }));
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(output, 0, readback, 0, size);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const values = Array.from(new Float32Array(readback.getMappedRange()));
    readback.unmap();
    return values;
  }, sceneShader + depositProbe);
  assert.ok(inner > 0.1 && outer > 0.1);
  assert.equal(gap, 0);
});
