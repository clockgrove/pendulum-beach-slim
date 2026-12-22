import { cameraControls } from "./controls.js";
import { displayInterval, isSoftware, Quality, tiers } from "./quality.js";
import { scene } from "./scene.js";
import { rocksNear } from "./terrain.js";
import { views } from "./views.js";

const canvas = document.querySelector("canvas");
const message = document.querySelector("p");
const select = document.querySelector("select");
const timing = document.querySelector("#timing");
const params = new URLSearchParams(location.search);
const study = params.get("study");
const preset = Object.hasOwn(views, study) ? views[study] : {};
const frozen = params.has("t") && Number.isFinite(Number(params.get("t")));
// Fold large integers into a small offset before conversion to shader floats.
// Otherwise a large world-space translation erases sub-metre detail.
const seed = Number(params.get("seed") ?? 1) | 0;
const offset = 1 + ((seed - 1) * 0.61803398875 % 1) * 32;

let stopped = false;
function fail(error) {
  stopped = true;
  window.beachReady = false;
  console.error(error);
  message.hidden = false;
  message.textContent = "Unable to open the beach. Check WebGPU support and reload.";
}

async function start() {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error("No WebGPU adapter");
  const device = await adapter.requestDevice();
  device.lost.then(fail);
  device.onuncapturederror = e => fail(e.error);

  const context = canvas.getContext("webgpu");
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const module = device.createShaderModule({ code: scene });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "vertex" },
    fragment: { module, entryPoint: "fragment", targets: [{ format }] },
  });
  const uniform = device.createBuffer({
    size: 64,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const rockBuffer = device.createBuffer({
    size: 80 * 32,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  let section, count;
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniform } },
      { binding: 1, resource: { buffer: rockBuffer } },
    ],
  });

  async function unloadedFrames(count) {
    const timestamps = [];
    while (timestamps.length < count) timestamps.push(await new Promise(requestAnimationFrame));
    return timestamps;
  }
  const quality = new Quality(displayInterval(await unloadedFrames(13)), isSoftware(adapter));
  const camera = cameraControls(canvas);
  let remeasure = false, measuringCost = false, lastCost = -Infinity;
  select.disabled = quality.software;
  select.onchange = () => {
    quality.choose(select.value);
    remeasure = quality.automatic;
    canvas.focus({ preventScroll: true });
  };
  document.querySelector("footer").hidden = Object.hasOwn(views, study) || params.has("clean");
  message.hidden = true;

  let previous, frames = 0, elapsed = 0, seconds = 0;
  let previousData, submitted = false;
  document.onvisibilitychange = () => {
    previous = undefined;
    frames = elapsed = 0;
    quality.restart();
    remeasure = !document.hidden;
  };
  async function checkDisplay() {
    await device.queue.onSubmittedWorkDone();
    quality.recalibrate(await unloadedFrames(7));
    previous = undefined;
    frames = elapsed = 0;
    requestAnimationFrame(frame);
  }
  function frame(now) {
    if (stopped) return;
    const ms = previous === undefined ? 0 : now - previous;
    previous = now;
    if (!frozen && !quality.software && quality.automatic && (remeasure || quality.sample(ms))) {
      remeasure = false;
      checkDisplay().catch(fail);
      return;
    }
    if (ms > 0 && !frozen) {
      elapsed += ms;
      frames++;
      if (elapsed >= 500) {
        timing.textContent = Math.round(1000 * frames / elapsed) + " fps · " +
          (elapsed / frames).toFixed(1) + " ms";
        elapsed = frames = 0;
      }
    }
    const tier = tiers[quality.tier];
    const label = quality.automatic ? "Auto · " + tier.name : "Auto";
    if (select.options[0].text !== label) select.options[0].text = label;
    if (frozen && !submitted) timing.textContent = "Paused";

    const limit = device.limits.maxTextureDimension2D;
    const scale = Math.min(devicePixelRatio, limit / canvas.clientWidth,
      limit / canvas.clientHeight) * tier.scale;
    const width = Math.max(1, Math.round(canvas.clientWidth * scale));
    const height = Math.max(1, Math.round(canvas.clientHeight * scale));
    const dt = Math.min(ms / 1000, 0.1);
    const view = camera(dt);
    seconds = frozen ? Number(params.get("t")) : seconds + dt;
    const along = (preset.z ?? 0) + view.z + (offset - 1) * 7.31;
    const next = Math.round(along / 4) * 4;
    if (section !== next) {
      section = next;
      const rocks = rocksNear(section);
      count = rocks.length;
      device.queue.writeBuffer(rockBuffer, 0, new Float32Array(rocks.flatMap(r =>
        [r.x, r.base + .36 * r.height, r.z, r.height, r.rx, .64 * r.height, r.rz, 0])));
    }
    const data = new Float32Array([width, height, seconds, offset,
      view.yaw + (preset.yaw ?? 0), view.pitch + (preset.pitch ?? -.09) + .09,
      (preset.y ?? 1.65) * view.height / 1.65, along,
      preset.x ?? .38, preset.focal ?? .97, preset.daylight ?? 0, count,
      ...(preset.sun ?? [-.228, .072, .971]), preset.exposure ?? 1]);
    if (!previousData || data.some((v, i) => v !== previousData[i])) {
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      previousData = data;
      device.queue.writeBuffer(uniform, 0, data);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          loadOp: "clear", storeOp: "store",
        }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      const measure = quality.promotionBlocked && !measuringCost && now - lastCost >= 250;
      const commands = encoder.finish();
      const start = measure ? performance.now() : 0;
      device.queue.submit([commands]);
      if (measure) {
        measuringCost = true;
        lastCost = now;
        device.queue.onSubmittedWorkDone().then(() => {
          measuringCost = false;
          if (tiers[quality.tier] === tier) quality.recordCost(performance.now() - start);
        }, fail);
      }
    }
    if (!submitted && (frozen || timing.textContent)) {
      submitted = true;
      device.queue.onSubmittedWorkDone().then(() => {
        requestAnimationFrame(() => { window.beachReady = !stopped; });
      }, fail);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

start().catch(fail);
