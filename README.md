# Malibu at golden hour

[![Default view along the beach in clear golden light, with waves washing over the sand](docs/frames/readme/00-1920x1080.png)](docs/frames/readme/00-1920x1080.png)

| Breezy evening · scattered clouds · 12 m/s | High wind · overcast · 24 m/s |
| --- | --- |
| [![The same shore under scattered clouds as the sun sinks](docs/frames/readme/01-1920x1080.png)](docs/frames/readme/01-1920x1080.png) | [![Rough surf along the beach under a grey sky](docs/frames/readme/02-1920x1080.png)](docs/frames/readme/02-1920x1080.png) |

**[Walk onto the beach](https://clockgrove.github.io/pendulum-beach-tune/)** ·
[Reproduce the frames](#capture-frames)

The first frame shows the default view with a clear sky and a 7 m/s wind. All three frames
come from a real GPU at the same spot, 12 seconds into the scene. Click any frame for 1920×1080.

The beach needs WebGPU. Use a current Chrome, Edge, Firefox or Safari with hardware acceleration
enabled. [WebGPU availability](https://web.dev/blog/webgpu-supported-major-browsers) depends on
your operating system, GPU and driver.

## How the beach was built

[The brief](docs/BRIEF.md) started with a wave breaking at your feet.
[Issue #2](https://github.com/clockgrove/pendulum-beach-tune/issues/2) and
[PR #3](https://github.com/clockgrove/pendulum-beach-tune/pull/3) set up the brief, reference
photographs and GPU capture tools.

[Pendulum](https://github.com/clockgrove/pendulum) ran a queue of Objectives. Agents planned,
built, reviewed and merged each one. Follow the issues for the plans and the pull requests
for the changes and reviews, in merge order.

| Objective | What it added | Pull request |
| --- | --- | --- |
| [#6](https://github.com/clockgrove/pendulum-beach-tune/issues/6) | Fifteen photographic studies and a way to measure rendered frames against them. | [#19](https://github.com/clockgrove/pendulum-beach-tune/pull/19) |
| [#7](https://github.com/clockgrove/pendulum-beach-tune/issues/7) | A walkable WebGPU beach that adjusts rendering quality to the device. | [#20](https://github.com/clockgrove/pendulum-beach-tune/pull/20) |
| [#8](https://github.com/clockgrove/pendulum-beach-tune/issues/8) | Wind-driven swells and a path of sunlight across the open sea. | [#21](https://github.com/clockgrove/pendulum-beach-tune/pull/21) |
| [#9](https://github.com/clockgrove/pendulum-beach-tune/issues/9) | Wet rocks casting long shadows across rippled sand. | [#22](https://github.com/clockgrove/pendulum-beach-tune/pull/22) |
| [#10](https://github.com/clockgrove/pendulum-beach-tune/issues/10) | Controls for sun height, cloud cover and wind speed. | [#23](https://github.com/clockgrove/pendulum-beach-tune/pull/23) |
| [#12](https://github.com/clockgrove/pendulum-beach-tune/issues/12) | Moving patterns of light on sand beneath the shallows. | [#24](https://github.com/clockgrove/pendulum-beach-tune/pull/24) |
| [#11](https://github.com/clockgrove/pendulum-beach-tune/issues/11) | A simulation of waves running up the sand and draining back, with waterline views of the cycle. | [#25](https://github.com/clockgrove/pendulum-beach-tune/pull/25), [#27](https://github.com/clockgrove/pendulum-beach-tune/pull/27) |
| [#15](https://github.com/clockgrove/pendulum-beach-tune/issues/15) | Spatial sound for breakers, wash, pebbles and wind. | [#28](https://github.com/clockgrove/pendulum-beach-tune/pull/28) |
| [#14](https://github.com/clockgrove/pendulum-beach-tune/issues/14) | A reflection of the sky that fades as wet sand drains. | [#29](https://github.com/clockgrove/pendulum-beach-tune/pull/29) |
| [#13](https://github.com/clockgrove/pendulum-beach-tune/issues/13) | Lace-like foam that strands in lines at the high-water mark. | [#30](https://github.com/clockgrove/pendulum-beach-tune/pull/30) |
| [#17](https://github.com/clockgrove/pendulum-beach-tune/issues/17) | Rock, pebble and shell detail that stays visible through the wash. | [#31](https://github.com/clockgrove/pendulum-beach-tune/pull/31) |
| [#16](https://github.com/clockgrove/pendulum-beach-tune/issues/16) | Clearer sunlight through the moving sheet of water and steadier foam on breaking waves. | [#33](https://github.com/clockgrove/pendulum-beach-tune/pull/33) |

## Run locally

From the repository root, serve the static files with Python 3. No build step is needed.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in a WebGPU browser.
Use loopback locally or HTTPS when hosting elsewhere so the browser can enable WebGPU.

## Capture frames

On a machine with Node.js and the [GPU capture service](AGENTS.md#a-real-gpu) running
(`GPU_CAPTURE` set), run this from the repository root. The service serves the checkout
itself, so you can stop the Python server first.

```sh
node scripts/gpu-capture.mjs --out shots \
  --ready 'window.beachReady && !window.beachStats.software && window.beachStats.tier === "high"' \
  '/index.html?t=12&seed=1&tier=high@1920x1080' \
  '/index.html?t=12&seed=1&tier=high&sun=0.35&clouds=scattered&wind=12@1920x1080' \
  '/index.html?t=12&seed=1&tier=high&clouds=overcast&wind=24@1920x1080'
```

The script waits for hardware rendering at high quality, writes `00-1920x1080.png` through
`02-1920x1080.png` in `shots/` in gallery order and prints the adapter and console messages.
It exits with code 3 if `GPU_CAPTURE` is unset.

Without the service, open any of the paths above on your local server, leaving off
`@1920x1080`. Set the viewport to 1920×1080 and take a browser screenshot once
`window.beachReady` is true in the console.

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
