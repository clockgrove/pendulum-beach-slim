# pendulum-beach-tune

A Malibu beach at the golden hour, live in the browser on WebGPU: the story is [docs/BRIEF.md](docs/BRIEF.md).

It is built by [Pendulum](https://github.com/clockgrove/pendulum), which turns GitHub issues into reviewed, merged pull
requests with a coding agent. Each part of the scene is an Objective issue; follow the closed ones to see how it was
made.

## Visit the beach

[Open the scene](https://clockgrove.github.io/pendulum-beach-tune/) in a WebGPU browser.
For a local visit, run `python3 -m http.server 8000 --bind 127.0.0.1` in this directory and
open [localhost](http://127.0.0.1:8000/). The static page needs no build.

- Drag the view with a mouse or finger. Use ← and → to turn, I to look up and K to look down.
- Hold the onscreen arrows, W and S, or ↑ and ↓ to walk along the shore.
- Press C or tap **Crouch** to lower your eyes to the waterline. Press C again or tap **Stand** to rise.
- Open the quality menu to choose Low, Medium or High (50%, 75% or 100% of native width and height).
  Auto follows the display refresh rate. A software adapter stays on Low. The live readout shows
  frames per second and milliseconds per frame.

## Reproduce a view

Append `?t=3.5&seed=12&tier=high` to freeze the scene at 3.5 seconds. The camera still works.
All three parameters are optional. Leave out `t` for live animation. The integer seed defaults to 1.
A frozen view defaults to High on hardware and replaces the changing readout with “Frozen”.
Use the same viewport, device pixel ratio, tier and device when comparing frames.

```sh
node scripts/gpu-capture.mjs --out /tmp/beach --ready 'window.beachReady' '/?t=3.5&seed=12&tier=high@1920x1080'
```

`window.beachReady` becomes true after the first completed draw. `window.beachStats` reports
the camera, time, seed, tier, automatic mode (`auto`), software flag, completed frames,
smoothed frame interval (`frameMs`), `fps` and time to GPU completion (`workMs`).

Compare a full-size frame with a photograph using the [look studies and commands](docs/LOOK.md).

## License

Code: MIT ([LICENSE](LICENSE)). Third-party assets and libraries: [CREDITS.md](CREDITS.md). Reference photographs:
[reference/SOURCES.md](reference/SOURCES.md).
