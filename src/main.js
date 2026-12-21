import { createCamera, sceneOptions } from "./camera.js";
import { createQuality, estimateRefresh, TIERS } from "./quality.js";
import { createRenderer } from "./renderer.js";

const canvas = document.querySelector("#scene");
const status = document.querySelector("#status");
const controls = document.querySelector("#controls");
const stance = document.querySelector("#stance");
const qualitySelect = document.querySelector("#quality");
const mode = document.querySelector("#mode");
const metrics = document.querySelector("#metrics");
const camera = createCamera();
const options = sceneOptions(location.search);
const frozen = options.time !== null;
window.beachReady = false;

function fail(error) {
  console.error(error);
  window.beachReady = false;
  controls.hidden = true;
  status.textContent = `Couldn’t open the beach. ${error.message}`;
  status.hidden = false;
}

function bindCamera() {
  let drag;
  canvas.addEventListener("pointerdown", event => {
    if (drag || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = event;
  });
  canvas.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.pointerId) return;
    const scale = 2.5 / Math.min(canvas.clientHeight, canvas.clientWidth);
    camera.look((event.clientX - drag.clientX) * scale, (drag.clientY - event.clientY) * scale);
    drag = event;
  });
  canvas.addEventListener("lostpointercapture", event => {
    if (event.pointerId === drag?.pointerId) drag = null;
  });

  for (const id of ["forward", "back"]) {
    const button = document.getElementById(id);
    const step = () => { camera.pose.along += id === "forward" ? 0.16 : -0.16; };
    button.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      button.setPointerCapture(event.pointerId);
      camera.held.add(id);
      step();
    });
    button.addEventListener("lostpointercapture", () => camera.held.delete(id));
    button.addEventListener("click", event => {
      if (event.detail === 0) step();
    });
  }

  stance.addEventListener("click", () => {
    const low = camera.toggleStance();
    stance.querySelector("span").textContent = low ? "Stand" : "Crouch";
    stance.classList.toggle("standing-up", low);
  });

  const keys = ["w", "s", "arrowup", "arrowdown", "arrowleft", "arrowright", "i", "k", "c"];
  window.addEventListener("keydown", event => {
    const key = event.key.toLowerCase();
    if (event.altKey || event.ctrlKey || event.metaKey || !keys.includes(key)) return;
    if (event.target === qualitySelect) return;
    event.preventDefault();
    if (key === "c") {
      if (!event.repeat) stance.click();
    } else {
      camera.held.add(key);
    }
  });
  window.addEventListener("keyup", event => camera.held.delete(event.key.toLowerCase()));
  function release() {
    drag = null;
    camera.held.clear();
  }
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", release);
}

async function calibrate() {
  const intervals = [];
  let previous = await new Promise(requestAnimationFrame);
  for (let i = 0; i < 8; i++) {
    const now = await new Promise(requestAnimationFrame);
    intervals.push(now - previous);
    previous = now;
  }
  return estimateRefresh(intervals);
}

async function start() {
  const [{ draw, software }, targetMs] = await Promise.all([createRenderer(canvas), calibrate()]);
  const quality = createQuality({ software, targetMs });
  quality.choose(options.tier ?? (frozen ? TIERS.length - 1 : null));
  for (const { name } of TIERS) qualitySelect.add(new Option(name, name.toLowerCase()));
  qualitySelect.disabled = software;

  function showTier() {
    const { name } = TIERS[quality.index];
    qualitySelect.value = quality.auto ? "auto" : name.toLowerCase();
    mode.textContent = quality.auto ? `Auto · ${name}` : name;
  }

  let generation = 0;
  let lastDraw;
  function resetSampling() {
    generation++;
    lastDraw = undefined;
  }
  qualitySelect.addEventListener("change", () => {
    quality.choose(qualitySelect.selectedIndex === 0 ? null : qualitySelect.selectedIndex - 1);
    resetSampling();
    showTier();
  });
  document.addEventListener("visibilitychange", resetSampling);
  bindCamera();
  showTier();

  let pending = 0;
  let stopped = false;
  let frames = 0;
  let time = options.time ?? 0;
  let frameMs;
  let lastTick;
  let lastReport = -Infinity;

  async function frame(now) {
    if (stopped) return;
    requestAnimationFrame(frame);
    const elapsed = (now - (lastTick ?? now)) / 1000;
    lastTick = now;
    if (document.hidden) return;
    camera.advance(elapsed);
    if (!frozen) time += elapsed;
    if (quality.measureRefresh(elapsed * 1000)) {
      resetSampling();
      return;
    }
    if (pending >= 2) return;

    const interval = now - lastDraw;
    lastDraw = now;
    const epoch = generation;
    const { name, scale } = TIERS[quality.index];
    const ratio = devicePixelRatio * scale;
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    const pose = { ...camera.pose };
    const seconds = time;
    const started = performance.now();
    pending++;
    try {
      await draw({ width, height, ...pose, time: seconds, seed: options.seed });
    } catch (error) {
      stopped = true;
      fail(error);
      return;
    }
    pending--;
    if (stopped || epoch !== generation) return;
    const workMs = performance.now() - started;
    if (interval > 0) {
      frameMs = frames === 1 ? interval : frameMs + (interval - frameMs) * 0.1;
      quality.sample(interval, workMs);
    } else {
      frameMs = Math.max(0.1, workMs);
    }
    const fps = 1000 / frameMs;
    window.beachStats = {
      camera: pose, time: seconds, seed: options.seed, software, auto: quality.auto,
      tier: name, frameMs, fps, workMs, frames: ++frames,
    };
    if (frames === 2 || now - lastReport >= 500) {
      metrics.textContent = frozen ? "Frozen" : `${Math.round(fps)} fps   ${frameMs.toFixed(1)} ms`;
      lastReport = now;
    }
    if (name !== TIERS[quality.index].name) {
      resetSampling();
      showTier();
    }
    if (!window.beachReady) {
      status.hidden = true;
      controls.hidden = false;
      window.beachReady = true;
    }
  }

  requestAnimationFrame(frame);
}

start().catch(fail);
