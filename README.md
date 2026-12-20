# pendulum-beach-tune

A Malibu beach at the golden hour, live in the browser on WebGPU: the story is [docs/BRIEF.md](docs/BRIEF.md).

It is built by [Pendulum](https://github.com/clockgrove/pendulum), which turns GitHub issues into reviewed, merged pull
requests with a coding agent. Each part of the scene is an Objective issue; follow the closed ones to see how it was
made.

## Open sea

Open `/index.html?view=sea&wind=7&direction=0` to face the swell. The same view is available as
`view=golden-swell`. Try `view=open-sea-glitter` for the lower gaze toward the glitter. Omit `view` to
start looking along the beach. Wind speed is in metres per second, clamped to 0–30. Try 2 for calm,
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

## License

Code: MIT ([LICENSE](LICENSE)). Third-party assets and libraries: [CREDITS.md](CREDITS.md). Reference photographs:
[reference/SOURCES.md](reference/SOURCES.md).
