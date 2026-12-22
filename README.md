# pendulum-beach-slim

A Malibu beach at the golden hour, live in the browser on WebGPU: the story is [docs/BRIEF.md](docs/BRIEF.md).

It is built by [Pendulum](https://github.com/clockgrove/pendulum), which turns GitHub issues into reviewed, merged pull
requests with a coding agent. Each part of the scene is an Objective issue; follow the closed ones to see how it was
made.

## Walk the shore

Serve this directory over localhost (for example, `python3 -m http.server 8000 --bind 127.0.0.1`)
or HTTPS and open `index.html` in a WebGPU browser. No build step is needed.

- Drag to look, or use the arrow keys. Hold **W** or **S**, or press and hold the on-screen arrows, to
  walk up or down the beach. **C** or the Crouch button toggles between standing and the waterline.
- Open **Weather** to lower the sun, change cloud cover or set wind speed. These also work
  while paused. Try [scattered clouds](index.html?clouds=scattered&wind=12) or
  [dusk](index.html?sun=0). `sun` runs from 0 (dusk) to 1 (golden hour). `clouds` takes
  `clear`, `scattered` or `overcast`. Wind is in metres per second.
- The bottom-right menu shows the current quality and the measured frame rate and mean frame interval
  over the last half second. High, Medium and Low render the same scene at 100%, 75% and 50% of native
  dimensions, limited by the adapter. Select Auto to resume tuning.
- Auto samples the display cadence before drawing, starts high and steps down after two slow seconds.
  It briefly pauses drawing to recheck the display when a new steady frame rate differs from
  the target, then every 15 seconds while the mismatch persists.
  After dropping a tier, Auto tries to move back up after 10 smooth seconds and again after 20.
  If both attempts fail, it waits for two consecutive batches of faster GPU completions or
  a change in display refresh rate. Each failed probe requires a further speedup to try again.
  Software renderers stay on Low.

## Reproduce a frame

Use `?t=12&seed=1` to pause at 12 seconds with integer seed 1. On the same adapter at the same size,
paused links reproduce the opening camera and pixels. They start at High on hardware and Low on software
so timing noise cannot affect captures. Without `t`, the scene runs live. Seed defaults to 1.
Wait for `window.beachReady` after navigation. For example, on a machine with the GPU service:

```sh
node scripts/gpu-capture.mjs --out .gpu-capture/shots --ready "window.beachReady" "/index.html?t=12&seed=1@1920x1080"
```

## Checks

Use Node 26 and run `npm ci` then `npm test` for the fast suite. It runs the shore quality checks
(`test/*.test.js`) and the photographic study checks (`test/*.test.mjs`) without a browser.

The merge queue also runs `npm run test:full` for `test/*.browser.js`. It runs one file at a time
so separate Chromium processes do not compete for CPU while initializing SwiftShader.
These tests use a local Chromium headless shell
under `PLAYWRIGHT_BROWSERS_PATH` or the runner's Google Chrome. Set `CHROME_BIN` to override the executable.
The browser opens only the test server on loopback.

Compare a PNG capture with a real beach by [measuring a study or making a full-size pair](docs/LOOK.md).

## License

Code: MIT ([LICENSE](LICENSE)). Third-party assets and libraries: [CREDITS.md](CREDITS.md). Reference photographs:
[reference/SOURCES.md](reference/SOURCES.md).

## Offshore water

Open [the sea view](index.html?view=sea) or add `wind=6&direction=8` to any view's query.
Wind speed is in m/s (0–25). Direction is the heading the waves travel in degrees from
shoreward (+x) towards negative z. Wind changes the wave spectrum, small facet slopes and
breaking, with a little residual swell in a lull. The default is 6 m/s towards 8°.
`view=glitter`, `view=swell` and `view=storm` set cameras, lighting and wind for the
[photographic studies](docs/LOOK.md). Glitter starts with scattered clouds and storm starts
overcast. Use the Weather panel or `clouds=clear` to open either sky.
Omit `t` for motion. Add `clean` to hide the controls.

On the GPU capture machine, run the following with a new output directory.

```sh
node scripts/sea.mjs sea-shots
```

This checks the wind and direction series, compares the horizon and nearby water 1/30 s
apart, measures the three studies and writes full-size pairs for inspection. The timing
image comes from `?view=sea&seaCost`. It measures the sea draw in isolation at the three
resolution scales, including attachment load and store. GPU timestamps are preferred.
Where unavailable, the report labels wall time from queue submission through completion.

## Beach geometry and studies

Import `bedHeight(x, z)` and `rocksNear(along)` from [terrain.js](src/terrain.js) for water queries.
Use metres, with x increasing inland, z along the walk and y up from still water. Pass the world z
coordinate of the simulation centre. Each rock has a horizontal ellipse centred on `x, z` with
semi-axes `rx, rz`, bed elevation `base`, relief `height` and crest bound `top`. These bounds
enclose the rendered cuts and pits. The list covers centres within 44 m either way along shore.

Append `&clean` to a paused link for an unobstructed view or `&study=ripples` for a close view.
The standing view across the beach is `inland`. The other terrain presets are `rocks`, `intertidal`, `pebbles` and `strand`. Each selects a position,
lens and lighting in the same scene. Run `node scripts/beach-studies.mjs` with the GPU service to
capture the opening view and all five studies into `.gpu-capture/beach/` and check every target.
Supply space-separated study names to inspect a subset.

### Clear water

[Look down into the wash](index.html?t=12&study=caustics) from a 22 cm crouch.
Remove `t=12` to see the light move. The wind ripples bend the view of the bed
and distort a moving network of light projected back toward the sun. Rock
shadows remove the focused light while leaving the ambient light on the sand.
The length of the refracted ray controls absorption and the shift from sand
through green to blue. The displaced sea takes over as the bed disappears.

Reproduce the [crouched](docs/frames/caustics.png) and [along-shore](docs/frames/along-shore.png)
frames with the GPU service and check the [photographic targets](docs/LOOK.md).

```sh
node scripts/gpu-capture.mjs --out .gpu-capture/water --ready "window.beachReady" "/index.html?t=12&study=caustics@1920x1080" "/index.html?t=12&clean@1920x1080"
node scripts/look.mjs measure caustics .gpu-capture/water/00-1920x1080.png
```

## Breaking waves and swash

Open [the low view](index.html?study=swash) to watch a wave spread around the rocks.
Use [the foam study](index.html?study=foam&t=0.5) to see the bubble rim in diffuse light.
Run `node scripts/swash.mjs` with the GPU service for the nine crouched frames, the
full-size foam comparison and the measured verdicts. The command prints its output directory.

The first six long waves of the offshore spectrum drive a shallow-water grid. The sea
boundary exchanges water in both directions. The other three boundaries are closed.
The solver steps depth and momentum over the sand and tapered rock heights, with
quadratic drag and an aeration field produced by steep, compressive fronts. Each
step is at most 1/60 s. The mesh uses the resulting surface height and slope,
including the rock relief. The window follows the walker one row at a time.
Each 80 m simulation covers the entire 32 m window with room for waves on
both sides. Centres are 24 m apart. Over the middle four metres between
centres the window interpolates depth and momentum with a single weight for
each simulation. This gives both cells at every internal face the same flux.
The water balance counts only the sea and the two ends of the window.

Live and bookmarked frames advance on the same 60 Hz clock from −7 s. A bookmark
before −2 s gets five seconds of lead-in. Loading a later bookmark takes longer
because it replays the whole history in batches before signalling readiness.
Entering stretches replay from the same origin in small batches, even when
paused. If a walk gets ahead of preparation the eye and rocks stay with the
last complete window until the requested stretch catches up.

After `window.beachReady`, read `window.beachSwash` each frame for sound or inspection.
Cell (i, j) lies at (x0 + i × dx, z0 + j × dz) metres. At offset
`4 * (j * width + i)` the shared Float32Array `data` holds depth in metres, uphill
and alongshore velocities in m/s, and breaking intensity from 0 to 1. The WebGPU
renderer uses this same data. Read it synchronously or copy it before the next frame.
`time` is in seconds, and `width` and `rows` bound the grid.

## Weather studies

On a machine with the GPU service, run `node scripts/weather.mjs` to check the controls against
paused links, follow a shadow from sea to sand, and capture the five default views and four
photographic studies in `.gpu-capture/weather/`. Pass `controls`, `shadows` or one or more
study names for a subset. The studies use `?t=12&seed=1&study=` followed by `dusk`, `clouds`,
`overcast` or `wind`. The aerial view looks down through the same cloud layer seen from the beach.

## Backwash and drainage

[Look down the strand](index.html?study=mirror) or freeze the
[cloud reflection at 15 seconds](index.html?study=mirror&t=15).
Each solver cell records the last time the sheet reached the nominal 4 mm
contact line. Over six seconds without another wash, the continuous film
breaks up and the dark grains lighten. Moving along the beach or reopening
a bookmark replays that history with the water.

Run `node scripts/mirror.mjs` on the GPU capture machine. It prints the output
directory, checks the [mirror targets](docs/LOOK.md) and follows the same
patch through [retreat](docs/mirror/retreat.png), [gloss](docs/mirror/fresh.png),
[drainage](docs/mirror/draining.png) and [dry sand](docs/mirror/dry.png).
It also checks the wet sand at 10 seconds in the swash view. Compare the
[clear sun glint](docs/mirror/clear.png) with the [overcast reflection](docs/mirror/overcast.png)
below the rocks. The sky stays visible when the glint disappears.

In the [full-size comparison](docs/mirror/pair.png), the render on the right
has a rockier horizon and a narrower mirror. The cloud breaks into sharper
streaks, with larger pebbles and fewer foam beads than in the photograph.
The exposed sand is cooler and the water to the right is more golden.
See [credits](CREDITS.md) for the photograph.
