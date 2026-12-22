import { soundFrame } from "./sound.js";

// Small collisions, each with two inharmonic resonances and a quick
// second knock as the stone settles. The current controls their density.
function rattle(samples, rate) {
  for (let start = 0; start < samples.length; start += Math.ceil(rate * (.003 + Math.random() * .024))) {
    const pitch = 2 * Math.PI * (550 + 2300 * Math.random()) / rate;
    const volume = .15 + .55 * Math.random();
    const delay = Math.round(rate * (.007 + .015 * Math.random()));
    for (let i = 0; i < .026 * rate; i++) {
      const tick = volume * Math.exp(-i / (.0035 * rate)) *
        (Math.sin(pitch * i) + .45 * Math.sin(1.63 * pitch * i));
      samples[(start + i) % samples.length] += tick;
      samples[(start + delay + i) % samples.length] += .43 * tick;
    }
  }
}

// The buffers supply texture only. The simulation plays the envelopes
// and moves the sources, with short ramps between rendered frames.
function voice(context, seconds, volume, filterType, frequency, release) {
  const buffer = context.createBuffer(1, seconds * context.sampleRate, context.sampleRate);
  const samples = buffer.getChannelData(0);
  if (filterType) {
    for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
  } else {
    rattle(samples, context.sampleRate);
  }

  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const gain = context.createGain();
  gain.gain.value = 0;
  const pan = context.createPanner();
  pan.panningModel = "HRTF";
  pan.refDistance = 2;
  pan.rolloffFactor = .35;
  gain.connect(pan).connect(context.destination);
  let filter;
  if (filterType) {
    filter = context.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    filter.Q.value = .7;
    source.connect(filter).connect(gain);
  } else {
    source.connect(gain);
  }
  source.start();

  let previous = 0;
  return ({ level, position }, now, immediate) => {
    function set(param, value, seconds) {
      if (immediate) {
        param.cancelScheduledValues(now);
        param.setValueAtTime(value, now);
      } else {
        param.setTargetAtTime(value, now, seconds);
      }
    }
    set(gain.gain, volume * level, level > previous ? .018 : release);
    previous = level;
    if (!position) return;
    set(pan.positionX, position[0], .02);
    set(pan.positionY, position[1], .02);
    set(pan.positionZ, position[2], .02);
    if (filter) set(filter.frequency, frequency * (.75 + level * .65), .08);
    else set(source.playbackRate, .65 + .7 * level, .06);
  };
}

export function createSurf(context) {
  const breaker = voice(context, 7, 2.5, "lowpass", 155, .23);
  const wash = voice(context, 5, .23, "bandpass", 2100, .08);
  const stones = voice(context, 11, .48, null, 0, .035);
  const wind = voice(context, 13, 1.15, "lowpass", 570, .18);
  return (frame, now = context.currentTime, immediate = false) => {
    breaker(frame.breaker, now, immediate);
    wash(frame.wash, now, immediate);
    stones(frame.stones, now, immediate);
    wind(frame.wind, now, immediate);
  };
}

export function beachAudio(button) {
  let context, play, latest, muted = false;
  function sync() {
    if (!context) return;
    button.textContent = muted ? "Unmute" : "Mute";
    if (muted || document.hidden) {
      context.suspend();
    } else {
      // Suspension freezes the audio clock, but the scene can keep moving.
      if (latest) play(latest, context.currentTime, true);
      context.resume();
    }
  }

  function toggle() {
    if (!context) {
      context = new AudioContext();
      play = createSurf(context);
    } else {
      muted = !muted;
    }
    sync();
  }

  button.onclick = toggle;
  // With the controls hidden a tap also mutes. Ignore look drags and
  // synthetic clicks from keyboard shortcuts such as crouch.
  let down;
  document.addEventListener("pointerdown", event => { down = event; });
  document.addEventListener("click", event => {
    if (!event.isTrusted || event.target === button) return;
    if (event.target instanceof HTMLCanvasElement && down &&
        Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 6) return;
    if (!context || button.closest("footer").hidden) toggle();
  });
  document.addEventListener("keydown", event => {
    if (event.code === "KeyM" && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey) {
      toggle();
    }
  });
  document.addEventListener("visibilitychange", sync);

  return (swash, data) => {
    if (!play) return;
    const eye = { yaw: data[4], pitch: data[5], y: data[6], z: data[7], x: data[8] };
    latest = soundFrame(swash, eye, { wind: data[12], angle: data[13] });
    if (!muted && !document.hidden) play(latest);
  };
}
