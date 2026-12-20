import assert from "node:assert/strict";
import test from "node:test";
import { openWebGPUPage } from "../smoke/webgpu-page.mjs";
import { sceneShader } from "../src/scene.js";

const probe = /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> values: array<vec4f>;

@compute @workgroup_size(1)
fn probe(@builtin(global_invocation_id) id: vec3u) {
  initView();
  let bare = vec4f(0, 0, 0, -1);
  if (id.x >= 11u) {
    // At a fixed footprint, dry ripples should keep their overcast shading
    // from grazing incidence to a steep view beyond the swash.
    view.weather.y = 2.0;
    let p = vec2f(8, 0);
    let point = vec3f(p.x, bedHeight(p), p.y);
    let ray = normalize(select(vec3f(1, -0.1, 0), vec3f(1, -2, 0), id.x == 12u));
    values[4u + id.x] = vec4f(strand(ray, point, vec2f(0.002), bare), 1);
    return;
  }
  if (id.x >= 6u) {
    // Compare the distant strand with dry sand at the same point, out of
    // texture range in x so the test sheet cannot cover it.
    view.frame.z = select(2.0, 5.0, id.x == 7u);
    view.sea.x = 30.0;
    view.sea.y = array(3.14159265, 3.14159265, 0.0, 1.57079633, 1.57079633)[id.x - 6u];
    view.lens.z = -12.0;
    let p = vec2f(select(2.5, 0.25, id.x == 10u), 12.4);
    let point = vec3f(p.x, bedHeight(p), p.y);
    let ray = normalize(point - eye());
    let distant = strand(ray, point, vec2f(0.002), bare);
    view.lens.w = p.y - 4.0;
    let dry = strand(ray, point, vec2f(0.002), bare);
    values[4u + id.x] = vec4f(distant, distance(distant, dry));
    return;
  }
  if (id.x > 0u) {
    // A uniform sheet straddles x = 0. Keep the same view over both grains of sand.
    view.pose.z = 0.75;
    let x = array(-0.00001, 0.00001, 0.0, 0.0, 0.0)[id.x - 1u];
    let point = vec3f(x, 0.5, 0.8);
    let ray = normalize(point - eye());
    let width = 0.002;
    var hit = bare;
    if (id.x >= 3u) {
      // A near rock, one at the refracted bed and one farther along the camera ray.
      let direction = refract(ray, shallowNormal(point.xz, width), 1.0 / 1.333);
      let path = 0.25 / (bedHeight(direction.xz) - direction.y);
      let below = array(0.01, path, 3.0)[id.x - 3u];
      hit = vec4f(0.83, 0.51, 0.32, distance(eye(), point) + below);
    }
    values[4u + id.x] = vec4f(strand(ray, point, vec2f(width), hit), 1);
    return;
  }
  let p = view.lens.zw + vec2f(14, 17) * 0.2;
  let rock = view.lens.zw + vec2f(24, 17) * 0.2;
  values[0] = sheetAt(p).flow;
  values[1] = sheetAt(p + vec2f(0.1, 0)).flow;
  values[2] = sheetAt(p + vec2f(0, 0.1)).flow;
  let eye = vec3f(rock.x, 1, rock.y);
  let ray = vec3f(0, -1, 0);
  let distance = traceSheet(eye, ray, 1.0);
  values[3] = vec4f(sheetAt(rock).elevation, distance,
                    traceSheet(eye, ray, 0.25), sheetAt(vec2f(8, 0)).flow.x);
  values[4] = vec4f(strand(ray, eye + ray * distance, vec2f(0.002), bare), cameraEye().y);
}
`;

test("shore WGSL interpolates the solved field and traces water over a raised bed", async (t) => {
  const page = await openWebGPUPage(t);
  await page.route("http://localhost/", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("http://localhost/");
  const [calm, breaking, crouched, clear] = await page.evaluate(async (code) => {
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: { module: device.createShaderModule({ code }), entryPoint: "probe" },
    });
    const view = device.createBuffer({
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const weather = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM });
    const size = 17 * 16;
    const output = device.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const readback = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
    const width = 40;
    function field(format, data) {
      const texture = device.createTexture({
        size: [width, width],
        format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      device.queue.writeTexture(
        { texture }, data, { bytesPerRow: data.byteLength / width }, [width, width],
      );
      return texture.createView();
    }
    const bed = field("r16float", new Float16Array(width * width).fill(0.25));
    async function sample(breaking, preset = 0, height = 0.375) {
      device.queue.writeBuffer(
        view,
        0,
        new Float32Array([1920, 1080, 0.1, 1, 0, 0, height, 0, 0, 0, -4, -3, 0, 0, preset, 0]),
      );
      const data = new Float16Array(width * width * 4);
      for (let i = 0; i < data.length; i += 4) {
        data.set([0.25, 0, 0, breaking], i);
      }
      const cell = (17 * width + 14) * 4;
      data.set([0.5, -2, 3, 0.75], cell);
      data.set([0.25, 1, -1, 0.25], cell + 4);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: view } },
          { binding: 1, resource: { buffer: output } },
          { binding: 2, resource: field("rgba16float", data) },
          { binding: 3, resource: sampler },
          { binding: 4, resource: bed },
          { binding: 5, resource: { buffer: weather } },
        ],
      }));
      pass.dispatchWorkgroups(13);
      pass.end();
      encoder.copyBufferToBuffer(output, 0, readback, 0, size);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const values = Array.from(new Float32Array(readback.getMappedRange()));
      readback.unmap();
      return values;
    }
    return [await sample(0), await sample(1), await sample(0, -1), await sample(0, -1, 1)];
  }, sceneShader + probe);

  const expected = [
    0.5, -2, 3, 0.75,
    0.375, -0.5, 1, 0.5,
    0.375, -1, 1.5, 0.375,
    0.5, 0.5, -1, 0,
  ];
  expected.forEach((value, index) => {
    assert.ok(Math.abs(calm[index] - value) < 0.002, `sample ${index} gave ${calm[index]}`);
  });
  assert.equal(calm[43], 0, "offshore wind leaves distant sand dry at 2 s");
  assert.equal(calm[47], 0, "offshore wind leaves distant sand dry at 5 s");
  assert.ok(calm[51] > 0.01, "onshore waves cover the same sand at 2 s");
  assert.equal(calm[55], 0, "crosswind waves stop short of x = 2.5 m");
  assert.ok(calm[59] > 0.01, "shoreward modes still cover x = 0.25 m in a crosswind");
  assert.equal(calm[19], 0.375, "a low standing camera stays at its study height");
  assert.ok(Math.abs(crouched[19] - 0.535) < 0.0001, "the crouched lens clears the water by 3.5 cm");
  assert.equal(clear[19], 1, "a crouched lens already above the crest stays in place");
  assert.ok(breaking[17] > calm[17] + 0.2, "breaking brightens the water");

  function difference(a, b) {
    return Math.hypot(...calm.slice(4 * a, 4 * a + 3).map((c, i) => c - calm[4 * b + i]));
  }
  assert.equal(difference(15, 16), 0, "overcast swash grains leave dry sand unchanged");
  assert.ok(difference(5, 6) < 0.01, "covered sand is continuous across the still-water line");
  assert.ok(difference(7, 8) > 0.1, "a nearer submerged rock retains more of its colour");
  assert.ok(difference(8, 9) < 0.001, "extinction stops at the refracted bed");
});
