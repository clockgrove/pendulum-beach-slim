import { cameraControls, weatherControls } from "./controls.js";
import { displayInterval, isSoftware, Quality, tiers } from "./quality.js";
import { createDepthTarget, depthFormat, frameBytes, scene } from "./scene.js";
import { rocksNear } from "./terrain.js";
import { Swash, grid as swashGrid } from "./swash.js";
import { eyeHeight, views } from "./views.js";
import { cloudModes, conditions, grid, incomingModes } from "./sea.js";

const canvas = document.querySelector("canvas");
const message = document.querySelector("p");
const select = document.querySelector(".quality select");
const timing = document.querySelector("#timing");
const params = new URLSearchParams(location.search);
const study = params.get("study");
const preset = Object.hasOwn(views, study) ? views[study] : {};
const weather = conditions(params, preset);
const benchmark = params.has("seaCost");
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
  const timestamps = benchmark && adapter.features.has("timestamp-query");
  const device = await adapter.requestDevice({
    requiredFeatures: timestamps ? ["timestamp-query"] : [],
  });
  device.lost.then(fail);
  device.onuncapturederror = e => fail(e.error);

  const context = canvas.getContext("webgpu");
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const module = device.createShaderModule({ code: scene });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "vertex" },
    depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: "always" },
    fragment: { module, entryPoint: "fragment", targets: [{ format }] },
  });
  const translucent = (vertex, fragment) => device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: vertex },
    // Test against the shore but keep the waves blending from far to near.
    depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: "greater" },
    primitive: { topology: "triangle-strip" },
    fragment: {
      module, entryPoint: fragment,
      targets: [{ format, blend: {
        color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
        alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
      } }],
    },
  });
  const ocean = await translucent("seaVertex", "seaFragment");
  const crests = await translucent("crestVertex", "crestFragment");
  const spray = await translucent("sprayVertex", "sprayFragment");
  const uniform = device.createBuffer({
    size: frameBytes,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const rockBuffer = device.createBuffer({
    size: 80 * 32,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const bookmark = frozen ? Number(params.get("t")) : 0;
  let swash = Swash.playback(weather, (preset.z ?? 0) + (offset - 1) * 7.31, bookmark);
  let swashWind = weather.wind;
  const waterBuffer = device.createBuffer({
    size: swash.upload.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const waterEntry = { binding: 2, resource: { buffer: waterBuffer } };
  let section, rocks = [];
  const rockGroup = (pipeline, ...extra) => device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniform } },
      { binding: 1, resource: { buffer: rockBuffer } }, ...extra,
    ],
  });

  const group = rockGroup(pipeline, waterEntry);
  const sprayGroup = rockGroup(spray);
  const waterGroup = pipeline => device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniform } }, waterEntry],
  });

  const seaGroup = waterGroup(ocean);
  const crestGroup = waterGroup(crests);

  function drawSea(pass, sectors, rings) {
    pass.setPipeline(ocean);
    pass.setBindGroup(0, seaGroup);
    pass.draw(2 * (sectors + 1), rings);
  }

  let travel = 0;
  function uniforms(width, height, seconds, view, dt) {
    const along = swash.follow((preset.z ?? 0) + view.z + (offset - 1) * 7.31, dt);
    const next = Math.round(along / 4) * 4;
    if (!benchmark && section !== next) {
      section = next;
      rocks = rocksNear(section);
      device.queue.writeBuffer(rockBuffer, 0, new Float32Array(rocks.flatMap(r =>
        [r.x, r.base + .36 * r.height, r.z, r.height, r.rx, .64 * r.height, r.rz, 0])));
    }
    // Offshore cameras supply their own lens and sun bearing.
    const beach = Object.hasOwn(views, study) || weather.x >= 0;
    const x = beach ? preset.x ?? .38 : weather.x;
    const zoom = beach ? preset.focal ?? .97 : weather.zoom;
    const sun = beach ? preset.sun ?? [-.228, .072, .971] : [0, 0, 0];
    // The seed translation is already included in along. Keep the ocean's
    // original one-seed phase relative to the terrain for every seed.
    return new Float32Array([width, height, seconds, offset,
      view.yaw + (preset.yaw ?? 0), view.pitch + (preset.pitch ?? -.09) + .09,
      eyeHeight(preset, view.height, along, rocks), along,
      x, zoom, weather.sun, weather.light,
      weather.wind, weather.angle, ...grid(width, height),
      x, 1, preset.daylight ?? 0, rocks.length,
      ...sun, preset.exposure ?? 1,
      weather.heightFraction, cloudModes.indexOf(weather.clouds),
      frozen || benchmark ? seconds * weather.wind : travel, swash.z0]);
  }

  if (benchmark) {
    const { measureSea } = await import("./benchmark.js");
    await measureSea(device, format, uniform, (w, h) => uniforms(w, h, 12, { ...weather, z: 0 }), drawSea);
    window.beachReady = !stopped;
    return;
  }

  async function unloadedFrames(count) {
    const timestamps = [];
    while (timestamps.length < count) timestamps.push(await new Promise(requestAnimationFrame));
    return timestamps;
  }
  const quality = new Quality(displayInterval(await unloadedFrames(13)), isSoftware(adapter));
  const camera = cameraControls(canvas, weather, preset.crouch);
  weatherControls(weather);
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
  let previousData, depth, submitted = false;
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
    seconds = frozen ? bookmark : seconds + dt;
    if (!frozen) travel += dt * weather.wind;
    if (weather.wind !== swashWind) {
      swashWind = weather.wind;
      if (frozen) {
        // Replay the same waves as a link opened at this wind and time.
        swash = Swash.playback(weather, swash.along, bookmark);
        previousData = undefined;
        window.beachReady = submitted = false;
      } else {
        // All active stretches share the incoming modes. Keep the water in motion.
        swash.modes.splice(0, swash.modes.length, ...incomingModes(weather));
      }
    }
    // Let the browser process input between batches for distant bookmarks.
    if (seconds - swash.time > .25) {
      swash.advanceTo(swash.time + .25);
      previous = undefined;
      requestAnimationFrame(frame);
      return;
    }
    const data = uniforms(width, height, seconds, view, dt);
    if (!previousData || data.some((v, i) => v !== previousData[i])) {
      if (!depth || canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        depth?.texture.destroy();
        depth = createDepthTarget(device, width, height);
      }
      previousData = data;
      swash.advanceTo(seconds);
      swash.snapshot();
      device.queue.writeBuffer(waterBuffer, 0, swash.upload);
      window.beachSwash = { ...swashGrid, z0: swash.z0, time: seconds, data: swash.frame };
      device.queue.writeBuffer(uniform, 0, data);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        depthStencilAttachment: depth.attachment,
        colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          loadOp: "clear", storeOp: "store",
        }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      drawSea(pass, data[14], data[15]);
      if (weather.wind > 11) {
        pass.setPipeline(crests);
        pass.setBindGroup(0, crestGroup);
        pass.draw(4, 64 * 64);
        pass.setPipeline(spray);
        pass.setBindGroup(0, sprayGroup);
        pass.draw(4, rocks.length);
      }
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
        requestAnimationFrame(() => { window.beachReady = submitted && !stopped; });
      }, fail);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

start().catch(fail);
