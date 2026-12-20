import { detailCamera } from "./debris.js";
import { colonyCamera, wetCamera } from "./rocks.js";
import { windyCamera } from "./spray.js";
import { bedHeight, dryCamera } from "./terrain.js";
import { createBeachAudio } from "./beach-audio.js";
import { soundSources } from "./sound-field.js";
import { createSwash } from "./swash.js";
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
const benchmarking = frozen && params.get("bench") === "1";
const scale = { low: 0.5, medium: 0.75, high: 1 };
const tiers = Object.keys(scale);

function numberParam(name, fallback) {
  const text = params.get(name)?.trim();
  const value = Number(text);
  return text && Number.isFinite(value) ? value : fallback;
}

function seedValue(text) {
  let hash = 0;
  for (const char of text)
    hash = (Math.imul(hash, 31) + char.codePointAt(0)) | 0;
  return hash;
}

const seed = seedValue(params.get("seed") ?? "1");
const standingHeight = 1.65;
const causticsCamera = {
  x: -1.567,
  y: standingHeight,
  z: 8.3885,
  yaw: -Math.PI / 2,
  pitch: -1.25,
  scale: 1.5,
  crouched: true,
};
const shoreStudies = new Map([
  ["barnacles", colonyCamera],
  ["caustics", causticsCamera],
  ["dry-sand-ripples", dryCamera],
  ["shore-detail", detailCamera],
  [
    "foam-cycle",
    {
      x: 4.16,
      y: bedHeight(4.16, -1.55) + standingHeight,
      z: -1.55,
      yaw: -1.26,
      pitch: -0.49,
      scale: 0.84,
      crouched: true,
    },
  ],
  [
    "swash-cycle",
    {
      x: 4.27,
      y: bedHeight(4.27, -1.55) + standingHeight,
      z: -1.55,
      yaw: -0.91,
      pitch: -0.3,
      scale: 0.89,
      crouched: true,
    },
  ],
  [
    "swash-foam",
    {
      x: 3.43,
      y: bedHeight(3.43, -0.39) + 0.75,
      z: -0.39,
      yaw: -1.12,
      pitch: -0.615,
      scale: 0.75,
    },
  ],
  ["wet-rocks", wetCamera],
  [
    "wet-sand-sheen",
    {
      x: 3.335,
      y: bedHeight(3.335, 1.145) + 0.243,
      z: 1.145,
      yaw: -3.084,
      pitch: -0.173,
      scale: 0.545,
    },
  ],
]);
const offshore = -Math.PI / 2;
const studies = new Map([
  [
    "golden-swell",
    { preset: 1, yaw: offshore, pitch: -0.067, clouds: "scattered" },
  ],
  [
    "open-sea-glitter",
    { preset: 2, yaw: offshore, pitch: -0.162, clouds: "scattered" },
  ],
  [
    "cloud-shadows",
    { preset: 3, yaw: offshore, pitch: -0.74, height: 480, clouds: "scattered" },
  ],
  [
    "overcast",
    { preset: 4, x: 32, yaw: -0.94, pitch: 0.029, clouds: "overcast" },
  ],
  ["windy-sea", windyCamera],
  ["sky-golden-hour", { preset: 5, yaw: offshore, pitch: 0.039 }],
]);
const shoreCamera = shoreStudies.get(params.get("study"));
const view = shoreCamera ? null : params.get("view");
const study = studies.get(view === "sea" ? "golden-swell" : view);
const preset = study?.preset ?? 0;
const x = study?.x ?? 0;
const camera = shoreCamera ?? {
  x,
  y: bedHeight(x, 0) + (study?.height ?? standingHeight),
  z: 0,
  yaw: study?.yaw ?? 0,
  pitch: study?.pitch ?? -0.1,
  scale: study?.scale ?? 0.96,
};
const pose = { ...camera };
let crouched = false;
const cloudTypes = ["clear", "scattered", "overcast"];
const clouds = params.get("clouds");
const weather = {
  sun: Math.max(0, Math.min(1, numberParam("sun", 1))),
  clouds: cloudTypes.includes(clouds) ? clouds : (study?.clouds ?? "clear"),
  wind: Math.max(0, Math.min(30, numberParam("wind", 7))),
  direction: ((numberParam("direction", 0) % 360) * Math.PI) / 180,
};
let dirty = true;
let running = true;
window.beachReady = false;

const sound = document.querySelector("#sound");
let audioContext;
let mix;
let audible = false;

function showSoundState() {
  sound.setAttribute("aria-pressed", String(audible));
  sound.title = audible ? "Mute sound" : "Enable sound";
}

function disableSound(error) {
  if (error) console.warn("Sound unavailable", error);
  audible = false;
  showSoundState();
  sound.hidden = true;
  if (audioContext && audioContext.state !== "closed") {
    audioContext.close().catch((error) => console.warn("Closing audio failed", error));
  }
}

function updateSound() {
  if (!audible) return;
  const field = window.beachSwash;
  if (field) mix.update(soundSources(field, weather, pose), pose);
}

function setSound(enabled) {
  if (!running || sound.hidden) return;
  try {
    audioContext ??= new AudioContext();
    if (enabled) audioContext.resume().catch(disableSound);
    mix ??= createBeachAudio(audioContext);
    audible = enabled;
    updateSound();
    mix.setMuted(!enabled);
    showSoundState();
  } catch (error) {
    disableSound(error);
  }
}

sound.hidden = !window.AudioContext;
sound.onclick = () => setSound(!audible);

function startSound(event) {
  if (!audioContext && event.button === 0 && !sound.contains(event.target)) {
    setSound(true);
  }
}

// Mouse activation starts on press. Touch grants it on release.
window.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse") startSound(event);
});
window.addEventListener("pointerup", startSound);

function setCrouched(low) {
  crouched = low;
  pose.y = low ? Math.max(0, bedHeight(pose.x, pose.z)) + 0.24 : camera.y;
  crouch.setAttribute("aria-pressed", String(low));
  crouch.querySelector("span").textContent = low ? "Stand" : "Crouch";
  dirty = true;
}
if (camera.crouched) setCrouched(true);

function bindWeather(redraw) {
  const sun = document.querySelector("#sun");
  const cover = document.querySelector("#clouds");
  const wind = document.querySelector("#wind");
  const sunlight = document.querySelector("#sunlight");
  const speed = document.querySelector("#speed");

  sun.value = weather.sun;
  cover.value = weather.clouds;
  wind.value = weather.wind;

  function describe() {
    const percent = Math.round(weather.sun * 100);
    sunlight.textContent =
      percent === 100 ? "Golden hour" : percent === 0 ? "Dusk" : percent + "%";
    speed.textContent = Number(weather.wind.toFixed(1)) + " m/s";
    sun.setAttribute("aria-valuetext", sunlight.textContent);
    wind.setAttribute("aria-valuetext", speed.textContent);
  }
  describe();

  document.querySelector("#weather").oninput = ({ target }) => {
    weather[target.id] = target === cover ? cover.value : target.valueAsNumber;
    describe();
    redraw();
  };
}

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
        pose.z += 0.5 * direction;
        dirty = true;
      }
    };
  }

  crouch.onclick = () => setCrouched(!crouched);

  window.onkeydown = (event) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.target instanceof HTMLSelectElement ||
      event.target instanceof HTMLInputElement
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
  window.onkeyup = (event) => {
    if (event.target === sound && event.code === "Space") return;
    return keys.delete(event.code);
  };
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
      pose.z += Math.sign(walk) * dt * 1.6;
      dirty = true;
    }
  };
}

function swashTextures(device, initial) {
  const size = [initial.width, initial.height];
  function texture(format, size) {
    return device.createTexture({
      size,
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }
  const history = texture("rgba16float", size);
  const flow = texture("rgba16float", size);
  // Keeping the planes together lets the bed and film share one upload.
  const atlasSize = [initial.width, 2 * initial.height];
  const terrain = texture("r16float", atlasSize);
  const water = new Float16Array(initial.data.length);
  const atlas = new Float16Array(2 * initial.bed.length);
  function upload(field) {
    water.set(field.history);
    device.queue.writeTexture({ texture: history }, water, { bytesPerRow: field.width * 8 }, size);
    water.set(field.data);
    for (let i = 0; i < field.bed.length; i++) {
      // Dry rock peaks would lift adjacent water during bilinear filtering.
      atlas[i] = field.data[4 * i] < 0.001
        ? bedHeight(
            field.x + (i % field.width) * field.spacing,
            field.z + Math.floor(i / field.width) * field.spacing,
          )
        : field.bed[i];
    }
    atlas.set(field.wetness, field.bed.length);
    device.queue.writeTexture({ texture: flow }, water, { bytesPerRow: field.width * 8 }, size);
    device.queue.writeTexture({ texture: terrain }, atlas, { bytesPerRow: field.width * 2 }, atlasSize);
  }
  const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  return {
    upload,
    history,
    entries: [
      { binding: 2, resource: flow.createView() },
      { binding: 3, resource: sampler },
      { binding: 4, resource: terrain.createView() },
    ],
  };
}

async function renderer(device) {
  const context = canvas.getContext("webgpu");
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  const shore = preset === 0 || preset === 4;
  const module = device.createShaderModule({ code: sceneShader });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "vertexMain" },
    fragment: {
      module,
      entryPoint: shore ? "shoreMain" : "offshoreMain",
      constants: { eyeX: camera.x, lensScale: camera.scale },
      targets: [{ format }],
    },
  });
  const values = new Float32Array(16);
  const sky = new Float32Array(4);
  const buffer = device.createBuffer({
    size: values.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const skyBuffer = device.createBuffer({
    size: sky.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  let wind = weather.wind;
  let seconds = frozen ? time : 0;
  let cameraZ = pose.z;
  let simulation;
  function swashFrame() {
    simulation ??= createSwash({ wind, direction: weather.direction, seed });
    return simulation.frame(seconds, cameraZ, frozen);
  }
  // Frozen offshore studies can defer the sheet until sound or a walk needs it.
  let field = !frozen || shore ? swashFrame() : null;
  Object.defineProperty(window, "beachSwash", {
    get: () => (field ??= swashFrame()),
  });
  const textures = shore ? swashTextures(device, field) : null;
  textures?.upload(field);
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer } },
      ...(textures?.entries ?? []),
      { binding: 5, resource: { buffer: skyBuffer } },
    ],
  });
  const foamGroup = textures ? device.createBindGroup({
    layout: pipeline.getBindGroupLayout(1),
    entries: [{ binding: 0, resource: textures.history.createView() }],
  }) : null;
  let drift = 0;
  return (nextTime, tier, timestampWrites) => {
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
    // Integrate live wind so changing speed keeps the clouds in place.
    drift = frozen
      ? time * weather.wind
      : drift + (nextTime - seconds) * weather.wind;
    const windChanged = wind !== weather.wind;
    if (windChanged) {
      wind = weather.wind;
      simulation = undefined;
    } else if (pose.z !== cameraZ) {
      // Anchor frozen replay before moving, even if sound has yet to read it.
      field ??= swashFrame();
    }
    if (windChanged || nextTime !== seconds || pose.z !== cameraZ) {
      seconds = nextTime;
      cameraZ = pose.z;
      if (field) field = swashFrame();
      textures?.upload(field);
    }
    try {
      updateSound();
    } catch (error) {
      disableSound(error);
    }
    values.set([
      w,
      h,
      seconds,
      seed,
      pose.yaw,
      pose.pitch,
      pose.y,
      pose.z,
      Number(crouched),
      0,
      field?.x ?? 0,
      field?.z ?? 0,
      weather.wind,
      weather.direction,
      preset === 0 && crouched ? -1 : preset,
      tiers.indexOf(tier),
    ]);
    sky.set([
      1 - weather.sun,
      cloudTypes.indexOf(weather.clouds),
      drift * Math.cos(weather.direction),
      drift * Math.sin(weather.direction),
    ]);
    device.queue.writeBuffer(skyBuffer, 0, sky);
    device.queue.writeBuffer(buffer, 0, values);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      timestampWrites,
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
    if (foamGroup) pass.setBindGroup(1, foamGroup);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    dirty = false;
  };
}

async function readPassTime(device, queries) {
  const size = queries.count * BigUint64Array.BYTES_PER_ELEMENT;
  const resolve = device.createBuffer({
    size,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const readback = device.createBuffer({
    size,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    const encoder = device.createCommandEncoder();
    encoder.resolveQuerySet(queries, 0, queries.count, resolve, 0);
    encoder.copyBufferToBuffer(resolve, 0, readback, 0, size);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const stamps = new BigUint64Array(readback.getMappedRange());
    let ns = 0n;
    for (let i = 0; i < stamps.length; i += 2) {
      if (stamps[i + 1] < stamps[i]) return 0;
      ns += stamps[i + 1] - stamps[i];
    }
    return Number(ns) / 1e6;
  } finally {
    readback.destroy();
    resolve.destroy();
  }
}

async function benchmark(device, draw, tier) {
  const samples = 20;
  const querySet = device.features.has("timestamp-query")
    ? device.createQuerySet({ type: "timestamp", count: samples * 2 })
    : null;
  try {
    for (let i = 0; i < 4; i++) {
      dirty = true;
      draw(time, tier);
    }
    await device.queue.onSubmittedWorkDone();
    if (!running) return;

    const start = performance.now();
    for (let i = 0; i < samples; i++) {
      dirty = true;
      const timestampWrites = querySet
        ? {
            querySet,
            beginningOfPassWriteIndex: i * 2,
            endOfPassWriteIndex: i * 2 + 1,
          }
        : undefined;
      draw(time, tier, timestampWrites);
    }
    await device.queue.onSubmittedWorkDone();
    const elapsed = performance.now() - start;
    const gpuMs = querySet ? await readPassTime(device, querySet) : 0;
    if (!running) return;
    const method = gpuMs ? "timestamp-query" : "queue-completed";
    const mean = (gpuMs || elapsed) / samples;
    console.warn(
      `Beach benchmark tier=${tier} size=${canvas.width}x${canvas.height} ` +
        `samples=${samples} method=${method} mean=${mean.toFixed(3)}ms`,
    );
    return mean;
  } finally {
    querySet?.destroy();
  }
}

function stop(error) {
  if (!running) return;
  running = false;
  disableSound();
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
  const requiredFeatures =
    benchmarking && adapter.features.has("timestamp-query")
      ? ["timestamp-query"]
      : [];
  const device = await adapter.requestDevice({ requiredFeatures });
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

  const tier = params.get("tier");
  if (frozen && tiers.includes(tier)) {
    controller.select(tier);
    quality.value = controller.tier;
  }
  if (benchmarking) {
    const mean = await benchmark(device, draw, controller.tier);
    if (!running) return;
    updateStats(mean);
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

  bindWeather(() => {
    dirty = true;
    if (frozen) {
      generation++;
      window.beachReady = false;
    }
  });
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
  controls.hidden = frozen && !audioContext;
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

  if (!benchmarking) await drawAndWait();
  if (!running) return;
  status.hidden = true;
  requestAnimationFrame(frame);
}

start().catch(stop);
