# AGENTS.md

A photo-real beach at the golden hour, live in the browser on WebGPU. `docs/BRIEF.md` is the story and the bar;
`reference/` holds photographs of real beaches the look is judged against (`reference/SOURCES.md` credits each).

## Rules

- Any library, engine or asset that makes it more real is welcome if it is open-licensed (CC0, MIT or similar):
  credit each one in `CREDITS.md` with its source and licence.
- Judge the look on full-size frames from a real GPU, beside the reference photographs. CI has no GPU of its own.

## A real GPU

    node scripts/gpu-capture.mjs --out DIR [--ready EXPR] "PATH@WxH" ["PATH@WxH" ...]

renders pages of this checkout, as its files are on disk (build first if the page needs it; dot-folders are not
served), in a desktop browser on this machine's graphics card, and writes one PNG per shot with the page's console
errors. `--ready` is a JS expression waited for before the shot. Exits 3 where the machine has no GPU service.
