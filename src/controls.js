export function cameraControls(canvas, start, crouching = false) {
  const held = new Set();
  const walks = new Map();
  const height = document.querySelector("#height");
  if (crouching) height.textContent = "Stand";
  const camera = { yaw: start.yaw, pitch: start.pitch, z: 0, height: crouching ? .22 : start.height };
  function look(dx, dy) {
    camera.yaw += dx;
    camera.pitch = Math.max(-1.54, Math.min(1.54, camera.pitch + dy));
  }
  height.onclick = () => {
    crouching = !crouching;
    height.textContent = crouching ? "Stand" : "Crouch";
  };

  let drag;
  canvas.onpointerdown = e => {
    if (drag || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    drag = e;
  };
  canvas.onpointermove = e => {
    if (drag?.pointerId !== e.pointerId) return;
    const scale = 2 / canvas.clientHeight;
    look((drag.clientX - e.clientX) * scale, (e.clientY - drag.clientY) * scale);
    drag = e;
  };
  canvas.onlostpointercapture = () => { drag = null; };

  for (const [id, direction] of [["back", -1], ["forward", 1]]) {
    const button = document.getElementById(id);
    button.onpointerdown = e => {
      if (e.button !== 0) return;
      button.setPointerCapture(e.pointerId);
      walks.set(e.pointerId, direction);
    };
    button.onlostpointercapture = e => walks.delete(e.pointerId);
    button.onclick = e => {
      if (e.detail === 0) camera.z += direction * 0.5;
    };
    button.oncontextmenu = e => e.preventDefault();
  }

  window.onkeydown = e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    if (e.code === "KeyC" && !e.repeat) height.click();
    if (e.code.startsWith("Arrow")) e.preventDefault();
    held.add(e.code);
  };
  window.onkeyup = e => held.delete(e.code);
  window.onblur = () => {
    walks.clear();
    held.clear();
    drag = null;
  };

  return dt => {
    const axis = (a, b) => Number(held.has(a)) - Number(held.has(b));
    look(axis("ArrowRight", "ArrowLeft") * dt, axis("ArrowUp", "ArrowDown") * dt);
    let walk = axis("KeyW", "KeyS");
    for (const direction of walks.values()) walk += direction;
    camera.z += Math.sign(walk) * dt * 1.6;
    const target = crouching ? 0.22 : start.height;
    camera.height += Math.sign(target - camera.height) *
      Math.min(Math.abs(target - camera.height), dt * 3.5);
    return camera;
  };
}

export function weatherControls(state) {
  const sun = document.querySelector("#sun");
  const clouds = document.querySelector("#clouds");
  const wind = document.querySelector("#wind");
  sun.value = state.heightFraction;
  clouds.value = state.clouds;
  wind.value = state.wind;
  function labels() {
    const hour = state.heightFraction === 0 ? "Dusk" :
      state.heightFraction === 1 ? "Golden hour" : Math.round(state.heightFraction * 100) + "%";
    const speed = state.wind.toFixed(1) + " m/s";
    document.querySelector("#hour").value = hour;
    document.querySelector("#speed").value = speed;
    sun.setAttribute("aria-valuetext", hour);
    wind.setAttribute("aria-valuetext", speed);
  }
  sun.oninput = () => { state.heightFraction = sun.valueAsNumber; labels(); };
  clouds.oninput = () => { state.clouds = clouds.value; };
  wind.oninput = () => { state.wind = wind.valueAsNumber; labels(); };
  labels();
}
