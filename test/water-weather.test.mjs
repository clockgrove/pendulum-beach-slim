import assert from "node:assert/strict";
import test from "node:test";
import { openWebGPUPage } from "../smoke/webgpu-page.mjs";
import { sceneShader } from "../src/scene.js";
import { windyCamera } from "../src/spray.js";

const probe = /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> samples: array<f32>;

@compute @workgroup_size(32)
fn probe(@builtin(global_invocation_id) id: vec3u) {
  initView();
  view.weather.y = f32(id.z);
  // Walk along the strand to sample both gaps and shadows in the broken cloud.
  view.pose.w = f32(id.x) * 8.0 - 128.0;
  let height = array(2.32, 1.12, -1.5)[id.y];
  let ray = normalize(vec3f(-15.0, height - eye().y, 0.0));
  let surf = windSurf(ray, pixelSize(), -eye().y / ray.y, vec3f(0.0));
  samples[(id.y * 3u + id.z) * 32u + id.x] = surf.g;
}
`;

test("cloud shadows reach blown spray, the breaking face and its apron", { timeout: 30_000 }, async (t) => {
  const page = await openWebGPUPage(t);
  await page.route("http://localhost/", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("http://localhost/");
  const samples = await page.evaluate(async ({ code, camera }) => {
    const device = await (await navigator.gpu.requestAdapter()).requestDevice();
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code }),
        entryPoint: "probe",
        constants: { lensScale: camera.scale, eyeX: camera.x },
      },
    });
    const uniform = (values) => {
      const buffer = device.createBuffer({
        size: 4 * values.length, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(buffer, 0, new Float32Array(values));
      return buffer;
    };
    const view = uniform([
      1920, 1080, 1, 49, camera.yaw, camera.pitch, camera.height, 0,
      0, 0, 0, 0, 24, 0, camera.preset, 2,
    ]);
    const size = 32 * 3 * 3 * 4;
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
        { binding: 5, resource: { buffer: uniform([0, 0, 24, 0]) } },
      ],
    }));
    pass.dispatchWorkgroups(1, 3, 3);
    pass.end();
    encoder.copyBufferToBuffer(output, 0, readback, 0, size);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const result = Array.from(new Float32Array(readback.getMappedRange()));
    readback.unmap();
    return result;
  }, { code: sceneShader + probe, camera: windyCamera });

  for (const [i, region] of ["spray", "face", "apron"].entries()) {
    const row = (cover) => {
      const start = (i * 3 + cover) * 32;
      return samples.slice(start, start + 32);
    };
    const clear = row(0);
    const scattered = row(1);
    const overcast = row(2);
    const visible = [...clear.keys()].filter((j) => clear[j] > 0.1);
    assert.ok(visible.every((j) => overcast[j] > 0 && overcast[j] < 0.95 * clear[j]), region);
    assert.ok(visible.some((j) => scattered[j] < 0.9 * clear[j]), `${region} in shadow`);
    assert.ok(visible.some((j) => scattered[j] > 0.98 * clear[j]), `${region} in sun`);
  }
});
