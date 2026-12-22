import { tiers } from "./quality.js";
import { createDepthTarget } from "./scene.js";

// Time the production sea draw alone, including attachment load/store.
// Read many timestamps together to keep CPU synchronization out of them.
export async function measureSea(device, format, uniform, dataFor, draw) {
  const count = 40;
  const queries = device.features.has("timestamp-query") && device.createQuerySet({
    type: "timestamp", count: 2 * count,
  });
  const usage = GPUBufferUsage;
  const size = count * 16;
  const resolve = queries && device.createBuffer({ size, usage: usage.QUERY_RESOLVE | usage.COPY_SRC });
  const read = queries && device.createBuffer({ size, usage: usage.COPY_DST | usage.MAP_READ });
  const lines = ["Open sea  /  1920 × 1080  /  6 m/s",
    queries ? "GPU timestamps" : "Queue submission to completion (wall clock)",
    "8 warmup draws + 32 samples  ·  median / p90"];
  for (const tier of tiers) {
    const width = 1920 * tier.scale, height = 1080 * tier.scale;
    const data = dataFor(width, height);
    device.queue.writeBuffer(uniform, 0, data);
    const target = device.createTexture({
      size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const view = target.createView();
    const depth = createDepthTarget(device, width, height);
    let times = [];
    for (let i = 0; i < count; i++) {
      const commands = device.createCommandEncoder();
      const pass = commands.beginRenderPass({
        colorAttachments: [{ view, loadOp: "load", storeOp: "store" }],
        depthStencilAttachment: depth.attachment,
        timestampWrites: queries ? {
          querySet: queries, beginningOfPassWriteIndex: 2*i, endOfPassWriteIndex: 2*i+1,
        } : undefined,
      });
      draw(pass, data[14], data[15]);
      pass.end();
      const buffer = commands.finish();
      const start = performance.now();
      device.queue.submit([buffer]);
      if (!queries) {
        await device.queue.onSubmittedWorkDone();
        times.push(performance.now() - start);
      }
    }
    if (queries) {
      const commands = device.createCommandEncoder();
      commands.resolveQuerySet(queries, 0, 2*count, resolve, 0);
      commands.copyBufferToBuffer(resolve, 0, read, 0, size);
      device.queue.submit([commands.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const ns = new BigUint64Array(read.getMappedRange());
      for (let i = 0; i < count; i++) times.push(Number(ns[2*i+1] - ns[2*i]) / 1e6);
      read.unmap();
    }
    target.destroy();
    depth.texture.destroy();
    times = times.slice(8).sort((a, b) => a-b);
    const median = (times[15] + times[16]) / 2;
    lines.push(tier.name + "  ·  " + width + " × " + height + "    " +
      median.toFixed(2) + " / " + times[28].toFixed(2) + " ms");
  }
  const report = document.createElement("pre");
  report.style.cssText = "padding: 2em; font: 22px/1.9 monospace";
  report.textContent = lines.join("\n");
  document.body.replaceChildren(report);
}
