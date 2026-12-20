import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { rocks } from "../src/rocks.js";
import { sceneShader } from "../src/scene.js";

// Three cuts across the isolated inland boulder's shadow, spaced 5 mm per sample.
const probe = /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> lightSamples: array<f32>;

// Trace into the group from above and both sides. Reject hits on a
// neighbour, and hits that the bed or water would hide.
var<private> winner: i32;
fn sampleRock(index: u32, eye: vec3f, ray: vec3f) -> f32 {
  let hit = rockHit(eye, ray, 6.0, 0.00005);
  let p = eye + hit.w * ray;
  if (winner != i32(index) || p.y <= max(0.0, bedHeight(p.xz))) { return 0.0; }
  return hit.g;
}

@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) id: vec3u) {
  if (id.y >= 3u) {
    let rock = id.y - 3u;
    let b = boulders[rock];
    let across = vec3f(b.axis.x,0,b.axis.y);
    let along = vec3f(-b.axis.y,0,b.axis.x);
    let index = id.y * 512u + id.x;
    if (id.x == 0u) {
      // The crown lies at the junction of the three upper cuts.
      let top = b.center + 0.14*b.radii.x*across + 0.36*b.radii.z*along;
      lightSamples[index] = sampleRock(rock, top + vec3f(0,2,0), vec3f(0,-1,0));
    } else {
      let x = 0.24*b.axis.y*b.radii.x + (f32(id.x % 16u)-11.0)*0.006;
      let y = (f32(id.x / 16u)+0.5)*0.012;
      let p = vec3f(b.center.x,y,b.center.z) + x*across;
      lightSamples[index] = min(sampleRock(rock, p-2.0*along, along), sampleRock(rock, p+2.0*along, -along));
    }
    return;
  }
  let distanceAlong = array(1.51, 2.0, 4.0)[id.y];
  let across = (f32(id.x) - 256.0) * 0.005;
  let down = -normalize(sun.xz);
  let p = boulders[6].center.xz + down * distanceAlong + vec2f(-down.y, down.x) * across;
  lightSamples[id.y * 512u + id.x] = rockLight(vec3f(p.x, bedHeight(p), p.y), 0.001, 1.0);
}
`;

test(
  "rock shadows darken at contact and soften across metres of sand",
  {
    timeout: 30_000,
  },
  async (t) => {
    const browser = await chromium.launch({
      args: [
        "--enable-unsafe-webgpu",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--enable-features=Vulkan",
        "--use-vulkan=swiftshader",
        "--disable-vulkan-surface",
      ],
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route("http://localhost/", (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
    );
    await page.goto("http://localhost/");
    // Record the winning rock. A negative green marker identifies shells after tide,
    // weed and contact blending without mistaking glints for barnacles.
    const code =
      sceneShader
        .replace("if (index < 0)", "winner = index; if (index < 0)")
        .replace("rock * shade, color,", "rock * shade, vec3f(-100),") + probe;
    const samples = await page.evaluate(
      async ({ code, rows }) => {
        const adapter = await navigator.gpu.requestAdapter();
        const device = await adapter.requestDevice();
        const pipeline = await device.createComputePipelineAsync({
          layout: "auto",
          compute: {
            module: device.createShaderModule({ code }),
            entryPoint: "probe",
          },
        });
        const size = rows * 512 * 4;
        const view = device.createBuffer({
          size: 64,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(
          view,
          0,
          new Float32Array([1920, 1080, 12, "1".codePointAt(0)]),
        );
        const output = device.createBuffer({
          size,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
        });
        const readback = device.createBuffer({
          size,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: view } },
              { binding: 1, resource: { buffer: output } },
            ],
          }),
        );
        pass.dispatchWorkgroups(8, rows);
        pass.end();
        encoder.copyBufferToBuffer(output, 0, readback, 0, size);
        device.queue.submit([encoder.finish()]);
        await readback.mapAsync(GPUMapMode.READ);
        return Array.from(new Float32Array(readback.getMappedRange()));
      },
      { code, rows: 3 + rocks.length },
    );

    const near = samples.slice(512, 1024);
    const far = samples.slice(1024, 1536);
    assert.ok(samples[256] < near[256] - 0.05, "darker at the rock's foot");
    for (const row of [near, far]) {
      assert.ok(row[256] < 0.65, "shadow reaches the centre");
      assert.ok(row[0] > 0.95 && row.at(-1) > 0.95, "sunlit on both sides");
    }
    const width = (row) =>
      row.filter((light) => light > 0.6 && light < 0.95).length;
    assert.ok(
      width(near) > 0 && width(far) > 1.5 * width(near),
      "penumbra widens",
    );
    const crowns = [],
      colonies = [];
    for (const [i, rock] of rocks.entries()) {
      const start = (3 + i) * 512;
      const label = [rock.x, rock.z];
      if (!(samples[start] > 0.3)) crowns.push(label);
      if (!samples.slice(start + 1, start + 512).some((value) => value < -1))
        colonies.push(label);
    }
    await t.test("every rock has a pale crown", () => {
      assert.deepEqual(crowns, [], "rocks without pale crowns");
    });
    await t.test("every rock has exposed barnacles", () => {
      assert.deepEqual(colonies, [], "rocks without exposed barnacles");
    });
  },
);
