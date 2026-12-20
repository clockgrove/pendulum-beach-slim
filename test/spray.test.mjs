import assert from "node:assert/strict";
import test from "node:test";
import { openWebGPUPage } from "../smoke/webgpu-page.mjs";
import { sceneShader } from "../src/scene.js";
import { windyCamera } from "../src/spray.js";

const probe = /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> samples: array<vec4f>;

@compute @workgroup_size(32)
fn probe(@builtin(global_invocation_id) id: vec3u) {
  initView();
  let z = f32(id.x) * 0.1 - 6.4;
  let air = normalize(vec3f(-15.0, 2.32 - eye().y, z));
  let face = normalize(vec3f(-15.0, 1.12 - eye().y, z));
  let pixel = pixelSize();
  let sea = vec3f(0.0);
  let sky = normalize(vec3f(-15.0, 2.32 - 1.65, z));
  let plume = windSurf(air, pixel, -eye().y / air.y, sea).g;
  let water = windSurf(face, pixel, -eye().y / face.y, sea).g;
  let blocked = windSurf(air, pixel, 5.0, sea).g + windSurf(face, pixel, 5.0, sea).g;
  view.pose.z = 1.65;
  samples[id.x] = vec4f(plume, water, blocked, windSurf(sky, pixel, 1000.0, sea).g);
}
`;

test("strong wind carries spray above the breaker and respects nearer surfaces", async (t) => {
  const page = await openWebGPUPage(t);
  await page.route("http://localhost/", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("http://localhost/");
  const [calm, storm, crosswind, later] = await page.evaluate(async ({ code, camera }) => {
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code }),
        entryPoint: "probe",
        constants: { lensScale: camera.scale, eyeX: camera.x },
      },
    });
    const size = 128 * 16;
    const uniform = (size) => device.createBuffer({
      size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const view = uniform(64);
    const weather = uniform(16);
    const output = device.createBuffer({
      size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const readback = device.createBuffer({
      size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: view } },
        { binding: 1, resource: { buffer: output } },
        { binding: 5, resource: { buffer: weather } },
      ],
    });
    async function sample(speed, heading, time) {
      device.queue.writeBuffer(view, 0, new Float32Array([
        1920, 1080, time, 49, camera.yaw, camera.pitch, camera.height, 0,
        0, 0, 0, 0, speed, heading, camera.preset, 2,
      ]));
      device.queue.writeBuffer(weather, 0, new Float32Array([
        0, 0, speed * time * Math.cos(heading), speed * time * Math.sin(heading),
      ]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(4);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, readback, 0, size);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const values = Array.from(new Float32Array(readback.getMappedRange()));
      readback.unmap();
      return values;
    }
    return [
      await sample(7, 0, 1), await sample(24, 0, 1),
      await sample(24, Math.PI / 2, 1), await sample(24, 0, 1.08),
    ];
  }, { code: sceneShader + probe, camera: windyCamera });

  assert.ok(calm.every((v) => v === 0), "ordinary winds leave the scene intact");
  const count = (check) => storm.filter((v, i) => i % 4 === 0 && check(v, i)).length;
  assert.ok(count((v) => v > 0.15) > 32, "a plume rises above the crest");
  assert.ok(count((_, i) => storm[i + 1] > 0.2) > 64, "a breaking face below it");
  assert.ok(count((v, i) => Math.abs(v - crosswind[i]) > 0.08) > 24, "spray follows wind heading");
  assert.ok(count((v, i) => Math.abs(v - later[i]) > 0.04) > 24, "the plume moves with time");
  assert.ok(count((_, i) => storm[i + 3] > 0.1) > 24, "spray above the horizon");
  assert.ok(count((_, i) => storm[i + 2] === 0) === 128, "nearby rocks occlude water and spray");
});
