import { TIERS } from "./quality.js";

export function sceneOptions(search) {
  const params = new URLSearchParams(search);
  const time = Number(params.get("t")?.trim() || NaN);
  const seed = Number(params.get("seed")?.trim() || NaN);
  const tier = TIERS.findIndex(t => t.name.toLowerCase() === params.get("tier")?.toLowerCase());
  return {
    time: Number.isFinite(Math.fround(time)) ? time : null,
    seed: Number.isSafeInteger(seed) ? seed : 1,
    tier: tier < 0 ? null : tier,
  };
}

const standing = 1.65;
const crouched = 0.14;

export function createCamera() {
  const pose = { yaw: 0, pitch: 0, along: 0, heightM: standing };
  const held = new Set();

  function look(horizontal, vertical) {
    pose.yaw = (pose.yaw + horizontal) % (2 * Math.PI);
    pose.pitch = Math.max(-1.35, Math.min(1.5, pose.pitch + vertical));
  }

  function toggleStance() {
    pose.heightM = pose.heightM === standing ? crouched : standing;
    return pose.heightM === crouched;
  }

  function advance(seconds) {
    const dt = Math.min(0.1, Math.max(0, seconds));
    const forward = held.has("w") || held.has("arrowup") || held.has("forward");
    const back = held.has("s") || held.has("arrowdown") || held.has("back");
    pose.along += (forward - back) * 1.6 * dt;
    look((held.has("arrowright") - held.has("arrowleft")) * 1.5 * dt,
         (held.has("i") - held.has("k")) * 1.2 * dt);
  }

  return { pose, held, look, toggleStance, advance };
}
