import { sceneShader } from "./scene.js";
import {
  QualityController,
  displayPeriod,
  isSoftwareAdapter,
} from "./quality.js";

const canvas = document.querySelector("#beach");
const controls = document.querySelector("#controls");
const status = document.querySelector("#status");
const quality = document.querySelector("#quality");
const metrics = document.querySelector("#metrics");
const crouch = document.querySelector("#crouch");
const params = new URLSearchParams(location.search);
const time = Number(params.get("t"));
const frozen = params.has("t") && Number.isFinite(time);
const scale = { low: 0.5, medium: 0.75, high: 1 };

function seedValue(text) {
  let hash = 0;
  for (const char of text)
    hash = (Math.imul(hash, 31) + char.codePointAt(0)) | 0;
  return hash;
}

const seed = seedValue(params.get("seed") ?? "1");
const pose = { yaw: 0, pitch: -0.1, height: 1.65, distance: 0 };
let dirty = true;
let running = true;
window.beachReady = false;

function look(dx, dy) {
  pose.yaw += dx;
  pose.pitch = Math.max(-1.55, Math.min(1.55, pose.pitch + dy));
  dirty = true;
}

function bindCamera() {
  const keys = new Set();
  const walkers = new Map();
  let drag;

  canvas.onpointerdown = (event) => {
    if (drag || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = event;
  };
  canvas.onpointermove = (event) => {
    if (event.pointerId !== drag?.pointerId) return;
    const radians = 1.5 / Math.min(canvas.clientWidth, canvas.clientHeight);
    look(
      (drag.clientX - event.clientX) * radians,
      (event.clientY - drag.clientY) * radians,
    );
    drag = event;
  };
  canvas.onlostpointercapture = (event) => {
    if (drag?.pointerId === event.pointerId) drag = null;
  };

  for (const [id, direction] of [
    ["back", -1],
    ["forward", 1],
  ]) {
    const button = document.getElementById(id);
    button.onpointerdown = (event) => {
      if (event.button !== 0) return;
      button.setPointerCapture(event.pointerId);
      walkers.set(event.pointerId, direction);
    };
    button.onlostpointercapture = (event) => walkers.delete(event.pointerId);
    button.onclick = (event) => {
      if (event.detail === 0) {
        pose.distance += 0.5 * direction;
        dirty = true;
      }
    };
  }

  crouch.onclick = () => {
    const low = pose.height === 1.65;
    pose.height = low ? 0.24 : 1.65;
    crouch.setAttribute("aria-pressed", String(low));
    crouch.querySelector("span").textContent = low ? "Stand" : "Crouch";
    dirty = true;
  };

  window.onkeydown = (event) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.target === quality
    )
      return;
    if (event.code === "KeyC" && !event.repeat) crouch.click();
    if (
      [
        "KeyW",
        "KeyS",
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
      ].includes(event.code)
    ) {
      event.preventDefault();
      keys.add(event.code);
    }
  };
  window.onkeyup = (event) => keys.delete(event.code);
  window.onblur = () => {
    keys.clear();
    walkers.clear();
    drag = null;
  };

  return (dt) => {
    const dx = keys.has("ArrowRight") - keys.has("ArrowLeft");
    const dy = keys.has("ArrowUp") - keys.has("ArrowDown");
    if (dx || dy) look(dx * dt * 1.4, dy * dt * 1.4);
    let walk = keys.has("KeyW") - keys.has("KeyS");
    for (const direction of walkers.values()) walk += direction;
    if (walk) {
      pose.distance += Math.sign(walk) * dt * 1.6;
      dirty = true;
    }
  };
}

async function renderer(device) {
  const context = canvas.getContext("webgpu");
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const module = device.createShaderModule({ code: sceneShader });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "vertexMain" },
    fragment: { module, entryPoint: "fragmentMain", targets: [{ format }] },
  });
  const values = new Float32Array(8);
  const buffer = device.createBuffer({
    size: values.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer } }],
  });
  return (seconds, tier) => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const factor = Math.min(
      devicePixelRatio,
      device.limits.maxTextureDimension2D / Math.max(width, height),
    );
    const w = Math.max(1, Math.round(width * factor * scale[tier]));
    const h = Math.max(1, Math.round(height * factor * scale[tier]));
    if (!dirty && frozen && canvas.width === w && canvas.height === h) return;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    values.set([
      w,
      h,
      seconds,
      seed,
      pose.yaw,
      pose.pitch,
      pose.height,
      pose.distance,
    ]);
    device.queue.writeBuffer(buffer, 0, values);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    dirty = false;
  };
}

function stop(error) {
  if (!running) return;
  running = false;
  window.beachReady = false;
  controls.hidden = true;
  status.hidden = false;
  status.textContent =
    "The beach needs WebGPU. Check your browser and graphics settings, then reload.";
  console.error(error);
}

async function start() {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error("No WebGPU adapter");
  const software =
    isSoftwareAdapter(adapter.info) || adapter.isFallbackAdapter === true;
  const device = await adapter.requestDevice();
  device.lost.then(stop);
  device.onuncapturederror = (event) => stop(event.error);
  const [draw, { targetMs }] = await Promise.all([
    renderer(device),
    displayPeriod(),
  ]);
  const controller = new QualityController({
    software,
    targetMs: targetMs || 1000 / 60,
    frozen,
  });
  if (software) {
    for (const option of quality.options) {
      option.disabled = ["medium", "high"].includes(option.value);
    }
  }

  const updateCamera = bindCamera();
  let previous;
  let generation = 0;
  function updateStats(frameMs = null) {
    const { tier, automatic } = controller;
    const fps = frameMs === null ? null : 1000 / frameMs;
    window.beachStats = { tier, automatic, software, frameMs, fps };
    window.beachReady = frameMs !== null;
    quality.options[0].textContent =
      "Auto · " + tier[0].toUpperCase() + tier.slice(1);
    metrics.textContent =
      frameMs === null
        ? "Measuring…"
        : Math.round(fps) + " fps · " + frameMs.toFixed(1) + " ms";
  }

  quality.onchange = () => {
    const before = controller.tier;
    controller.select(quality.value);
    if (controller.tier !== before) {
      generation++;
      previous = undefined;
      updateStats();
    } else {
      updateStats(window.beachStats?.frameMs);
    }
    dirty = true;
  };
  controls.hidden = frozen;
  if (frozen) {
    const reveal = () => {
      if (running) controls.hidden = false;
    };
    window.addEventListener("pointerdown", reveal, { once: true });
    window.addEventListener("keydown", reveal, { once: true });
  }

  document.onvisibilitychange = () => {
    previous = undefined;
    controller.sample(0);
  };

  async function drawAndWait() {
    const submission = generation;
    const start = performance.now();
    draw(frozen ? time : 0, controller.tier);
    await device.queue.onSubmittedWorkDone();
    if (running && frozen && submission === generation) {
      updateStats(Math.max(0.01, performance.now() - start));
    }
  }

  const startTime = performance.now();
  async function frame(now) {
    if (!running) return;
    try {
      const ms = now - previous;
      previous = now;
      if (ms > 0) {
        updateCamera(Math.min(ms, 100) / 1000);
        if (!frozen) {
          const before = controller.tier;
          const average = controller.sample(ms);
          if (before !== controller.tier || average !== undefined) {
            updateStats(average);
          }
          if (controller.needsCalibration) {
            const display = await displayPeriod();
            if (!running) return;
            if (controller.recalibrate(display.targetMs)) updateStats();
            now = display.now;
            previous = undefined;
          }
        }
      }
      if (frozen && !window.beachReady) await drawAndWait();
      else draw(frozen ? time : (now - startTime) / 1000, controller.tier);
      requestAnimationFrame(frame);
    } catch (error) {
      stop(error);
    }
  }

  await drawAndWait();
  if (!running) return;
  status.hidden = true;
  requestAnimationFrame(frame);
}

start().catch(stop);
