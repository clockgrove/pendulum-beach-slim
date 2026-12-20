# pendulum-beach-tune

A Malibu beach at the golden hour, live in the browser on WebGPU: the story is [docs/BRIEF.md](docs/BRIEF.md).

It is built by [Pendulum](https://github.com/clockgrove/pendulum), which turns GitHub issues into reviewed, merged pull
requests with a coding agent. Each part of the scene is an Objective issue; follow the closed ones to see how it was
made.

## Hear the beach

Tap or click once to start the sound. Use the speaker button beside **Crouch** to mute or
restore it. Turn or walk to hear the breakers, wash and retreating pebbles change position
around you. The wind comes from upwind. A frozen view holds the waves in place while you
listen. All four sounds are synthesised in the page with Web Audio.

## Change the day

Drag **Sun** left from golden hour to dusk, choose **Clear**, **Scattered** or **Overcast**,
and adjust **Wind** to change the waves and the speed of the clouds. On a frozen frame, press
a key or tap the scene to reveal the controls.

Open `/index.html?sun=0.5&clouds=scattered&wind=12` for a breezy evening. Set `sun` from
0 (dusk) to 1 (golden hour), and `clouds` to `clear`, `scattered` or `overcast`. The beach starts
at golden hour under a clear sky with a wind of 7 m/s. Try `wind=24` for strong wind.

These views set the camera and initial weather. Explicit weather parameters override the defaults.

- `/index.html?view=cloud-shadows&t=12&seed=1&tier=high` looks down through scattered clouds.
- `/index.html?view=overcast&t=12&seed=1&tier=high` looks along the grey shore.
- `/index.html?view=sky-golden-hour&t=12&seed=1&tier=high` faces the low sun over open water.

## Shallow water

Compare these views at 1920×1080 after `window.beachReady` becomes true.

- Look down from 0.24 m above the water at `/index.html?study=caustics&t=12.5&seed=1&tier=high`.
- Look along the shore at `/index.html?t=12&seed=1&tier=high`.

Remove the `t` parameter to watch the light move across the sand. Press C to stand or crouch.

## Open sea

Open `/index.html?view=sea&wind=7&direction=0` to face the swell. The same view is available as
`view=golden-swell`. Try `view=open-sea-glitter` for the lower gaze toward the glitter. Both
offshore views start with scattered clouds. Add `&clouds=clear` or `&clouds=overcast` to change
the sky. Omit `view` to start looking along the beach.

Wind speed is in metres per second, clamped to 0–30. Try 2 for calm,
7 for moderate (the default) and 15 for rough water. Direction is the angle of travel in degrees
from +X toward +Z, with 0 (shoreward) the default.

To compare frames, freeze time in seconds and keep the same seed, for example
`/index.html?view=sea&wind=7&t=12&seed=1`. Frozen views accept `tier=low`, `tier=medium` or
`tier=high` at 50%, 75% or 100% of each canvas dimension. Software rendering stays on low.

Add `&bench=1` to a frozen URL, for example `/index.html?view=sea&t=12&seed=1&tier=high&bench=1`.
After four warmup draws, the browser console reports the actual tier, internal resolution and mean
cost of 20 draws of the whole view including the sky. The page uses GPU render-pass timestamps
when available. The `queue-completed` fallback includes CPU submission through GPU completion of the
batch. Both exclude screenshot time. Wait for `window.beachReady` before capturing the result.

## Swash

The shallow-water grid follows you along the beach. Press C to crouch and W or S to walk.
It warms up for nine seconds before the opening frame. The sea and sheet follow elapsed
time, including time spent in a hidden tab. Camera movement uses at most 100 ms per frame.
At a fixed viewpoint, frozen shots replay from startup through `t=12`. Later shots replay
the preceding 21 seconds.

For sound, read `window.beachSwash` synchronously once the scene is ready. The object and
arrays are reused each frame. Copy values you need to keep. Cell `i = row * width + column`
is centred at `(x + column * spacing, z + row * spacing)` in world metres. The origin
moves as you walk. Starting at `4 * i`, `data` gives water depth in metres, X and Z
velocities in m/s and breaking intensity from 0 to 1. Both `data` and `bed` are
Float32Arrays. `bed[i]` is elevation above still water in metres, including rock tops.
`inflow` is cumulative net volume in cubic metres through the moving grid boundary.

The `wetness` Float32Array records the last wash at each cell. A sheet at least 4 mm deep
sets `wetness[i]` to 1. After the visible edge retreats, it falls linearly to 0 over four
seconds unless another wave reaches the cell first. The mirror fades before the grains dry.

To see the same strip of sand drain over four seconds, run this on a GPU capture host.
The middle frame is the wet-sand-sheen study.
Remove `t` from the study URL to watch the backwash live.

```sh
node scripts/gpu-capture.mjs --out shots \
  --ready 'window.beachReady && !window.beachStats.software && window.beachStats.tier === "high"' \
  '/index.html?study=wet-sand-sheen&t=7.25&seed=1&tier=high&clouds=scattered@1920x1080' \
  '/index.html?study=wet-sand-sheen&t=8.75&seed=1&tier=high&clouds=scattered@1920x1080' \
  '/index.html?study=wet-sand-sheen&t=11.25&seed=1&tier=high&clouds=scattered@1920x1080'
node scripts/look.mjs measure wet-sand-sheen shots/01-1920x1080.png
```

## License

Code: MIT ([LICENSE](LICENSE)). Third-party assets and libraries: [CREDITS.md](CREDITS.md). Reference photographs:
[reference/SOURCES.md](reference/SOURCES.md).
