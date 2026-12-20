// Generate mono textures once. The simulation supplies their envelopes and positions.
const rate = 24000;

function surf(samples, low, high, flutter) {
  const cutoff = (hz) => 1 - Math.exp((-2 * Math.PI * hz) / rate);
  const bottom = cutoff(low);
  const top = cutoff(high);
  let a = 0;
  let b = 0;
  let bass = 0;
  let strength = 1;
  let target = 1;
  for (let i = 0; i < samples.length; i++) {
    // Two low-pass stages soften the noise. Remove the bass below the band.
    a += top * (2 * Math.random() - 1 - a);
    b += top * (a - b);
    bass += bottom * (b - bass);
    if (i % flutter === 0) target = 0.5 + Math.random() * 0.5;
    strength += (2 * (target - strength)) / flutter;
    samples[i] = (b - bass) * strength;
  }
}

function rattle(samples) {
  for (let start = 0; start < samples.length; start += 40 + Math.floor(900 * Math.random() ** 2)) {
    const pitch = (2 * Math.PI * (650 + Math.random() * 1900)) / rate;
    const decay = 0.972 + Math.random() * 0.021;
    let amplitude = 0.3 + 0.7 * Math.random();
    for (let i = 0; i < 600 && start + i < samples.length; i++) {
      const phase = i * pitch;
      const knock = Math.sin(phase) + 0.6 * Math.sin(2.43 * phase) + Math.random() - 0.5;
      samples[start + i] += amplitude * knock;
      amplitude *= decay;
    }
  }
}

function texture(context, kind) {
  const buffer = context.createBuffer(1, 9 * rate, rate);
  const samples = buffer.getChannelData(0);
  if (kind === "break") surf(samples, 35, 165, 3000);
  if (kind === "wash") surf(samples, 550, 3900, 950);
  if (kind === "wind") surf(samples, 90, 580, 14500);
  if (kind === "pebbles") rattle(samples);

  // Fade the seam and leave headroom even for three coincident strips plus wind.
  const peak = { break: 0.15, wash: 0.055, pebbles: 0.08, wind: 0.11 };
  let max = 0;
  for (const value of samples) max = Math.max(max, Math.abs(value));
  for (let i = 0; i < samples.length; i++) {
    const fade = Math.min(1, i / 240, (samples.length - 1 - i) / 240);
    samples[i] *= (peak[kind] * fade) / max;
  }
  return buffer;
}

export function createBeachAudio(context) {
  const master = context.createGain();
  master.connect(context.destination);

  const voices = {};
  for (const kind of ["break", "wash", "pebbles", "wind"]) {
    const buffer = texture(context, kind);
    voices[kind] = [];
    for (let strip = 0; strip < (kind === "wind" ? 1 : 3); strip++) {
      const player = context.createBufferSource();
      player.buffer = buffer;
      player.loop = true;
      player.playbackRate.value = 0.94 + 0.06 * strip;
      const volume = context.createGain();
      volume.gain.value = 0;
      const stereo = context.createStereoPanner();
      player.connect(volume).connect(stereo).connect(master);
      player.start(0, 3 * strip);
      voices[kind].push({ gain: volume.gain, pan: stereo.pan, recent: 0, last: 0 });
    }
  }

  let previous = context.currentTime;
  function update(sources, pose) {
    const now = context.currentTime;
    const sin = Math.sin(pose.yaw);
    const cos = Math.cos(pose.yaw);
    const follow = 1 - Math.exp((previous - now) / 0.18);
    const counts = { break: 0, wash: 0, pebbles: 0, wind: 0 };
    for (const { kind, level, x, y, z } of sources) {
      const voice = voices[kind][counts[kind]++];
      const dx = x - pose.x;
      const dy = y - pose.y;
      const dz = z - pose.z;
      const distance = Math.hypot(dx, dy, dz);
      const radius = Math.max(1, distance);
      const right = dx * cos - dz * sin;
      const front = (dx * sin + dz * cos) * Math.cos(pose.pitch) + dy * Math.sin(pose.pitch);
      voice.pan.setTargetAtTime((0.9 * right) / radius, now, 0.025);
      const scale = (0.85 + (0.15 * front) / radius) / (1 + distance / 8);
      if (kind === "break") {
        // Emphasise the rising edge of a crest, then settle even on a frozen frame.
        voice.recent += (voice.last - voice.recent) * follow;
        voice.last = level;
        const onset = Math.max(0, level - voice.recent);
        voice.gain.cancelScheduledValues(now);
        voice.gain.setTargetAtTime(scale * (0.46 * level + 0.54 * onset), now, 0.016);
        if (onset > 0) voice.gain.setTargetAtTime(scale * 0.46 * level, now + 0.04, 0.16);
      } else {
        voice.gain.setTargetAtTime(scale * level, now, 0.03);
      }
    }
    previous = now;
  }

  function setMuted(muted) {
    master.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, 0.012);
  }

  return { update, setMuted };
}
