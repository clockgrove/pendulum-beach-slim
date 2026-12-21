# Measuring the beach

Pick a study by the cue you want to check in [the brief](BRIEF.md). Each linked photograph gives
one view of a material, lighting condition or part of the coast. The name beside the link identifies
the part of the scene responsible. See the [photo inventory](../reference/SOURCES.md) for provenance,
licences and credits.

Match the camera angle, crop, aspect ratio, light and stage of the wave. Capture a full-size PNG on
a real GPU. From the repository root, run `npm ci` once, then use the photograph's filename without
the extension as the study name.

```sh
node scripts/look.mjs measure swash-foam frame.png
node scripts/look.mjs pair swash-foam frame.png comparison.png
```

Open the comparison at 100% on each target device. The photograph is on the left and the frame on
the right, top aligned at native size with black below the shorter image. Check framing first.
For example, if the wash reaches too far up the beach, the sand sample may contain foam. Inspect
the named areas in the pair before tuning a material. Even when every number passes, look for
repeated shapes, implausible transitions or missing detail. Judge motion separately in the live scene.

## Reading the targets

[look.json](look.json) holds the fixed targets, sampling boxes and tolerances for every study.
The [measurement code](../scripts/look-metrics.mjs) uses the same procedure on photos and frames.
Each box is `[left, top, width, height]` in pixels from the top left at the study's `size`.
Scale each edge by the frame-to-photo dimension on its axis and round to the nearest pixel.
Exclude the right and bottom edges. Transparency is composited over black.

- **sRGB** gives the arithmetic mean of the pixels in each region in red, green, blue order on
  a 0–255 scale. Every channel has a tolerance of **±15**. The targets are rounded to integers.
- **Light** divides mean relative luminance in the first named region by that in the second.
  For each pixel, divide each channel by 255. Linearise the result `c` as `c / 12.92` up to
  0.04045 and `((c + 0.055) / 1.055)^2.4` above it. Compute `Y = 0.2126 R + 0.7152 G + 0.0722 B`
  on those linear values before averaging. Ratio targets are rounded to two decimals.
- **Scale** gives a median length in reference pixels. Scan every row for axis `x` or every column
  for `y` in the feature box. Take consecutive pixels with `Y >= threshold` for bright runs or
  `Y < threshold` for dark runs. Discard runs touching either end of the scan or shorter than
  `minWidth` after converting to reference pixels. Measure each surviving run's length for
  `width`, or the distance between consecutive surviving centres on the same line for `spacing`.
  Pool the measurements across lines and take the median. These are projected cross sections.
  For instance, the swash study measures dark gaps across the lace and bright thickness down
  through the leading rim. A cell measurement describes a chord through a hole in the pattern.

The tolerances are starting judgements for review. We allow about one fifth of each light ratio and
one quarter of each length, with at least one pixel for fine detail. Use the listed absolute margins.
A reading passes when its unrounded distance from the stored target is within the margin, including
the boundary. An empty sample, zero denominator or missing run measurement is a miss.

## View and light

### [swash-eye](../reference/swash-eye.jpg) · Shoreline framing

Place the horizon near the upper third. The standing viewpoint is inferred. Check the white lip above the darker roll and the thin sheet reaching the foreground.

- **sRGB** · sea 105 130 130 · breaker 172 177 171 · wash 151 153 146 · sand 139 132 114
- **Light** · breaker / sea 2.18 ± 0.44 · wash / sand 1.36 ± 0.27
- **Scale** · breaker height 8 ± 2 px

### [postcard-golden-hour](../reference/postcard-golden-hour.jpg) · Coastal composition

Look along the coast from above. The pale surf lines should converge around the bend, with almost no grain visible on the beach.

- **sRGB** · high sky 117 138 168 · horizon 253 211 165 · sea 136 131 126 · beach 107 88 82
- **Light** · horizon / high sky 2.85 ± 0.57 · sea / beach 2.16 ± 0.43
- **Scale** · surf band 3 ± 1 px

### [sky-golden-hour](../reference/sky-golden-hour.jpg) · Sky and sun

Look towards the low sun. Keep the hot core small and the fade through peach into blue smooth.

- **sRGB** · upper sky 127 156 165 · halo 254 228 167 · sun 254 254 251
- **Light** · halo / upper sky 2.56 ± 0.51
- **Scale** · sun core 23.5 ± 6 px

### [cloud-shadows](../reference/cloud-shadows.jpg) · Clouds and sea lighting

Use the aerial view to check the offset of blue shadows from cloud tops and the bright water visible between them.

- **sRGB** · cloud 196 200 203 · sunlit sea 166 172 178 · shadow 31 87 134
- **Light** · sunlit sea / shadow 4.67 ± 0.93 · cloud / sunlit sea 1.43 ± 0.29
- **Scale** · cloud breadth 95 ± 24 px

### [overcast](../reference/overcast.jpg) · Overcast lighting

Look down the strand beneath a grey ceiling. Check that the surf still separates from the sea without hard shadows.

- **sRGB** · sky 217 224 236 · sea 182 182 189 · sand 125 116 108
- **Light** · sky / sea 1.54 ± 0.31 · sea / sand 2.67 ± 0.53
- **Scale** · shore break height 9 ± 2.5 px

## Sea and wind

### [open-sea-glitter](../reference/open-sea-glitter.jpg) · Sea reflections

Face the sun. Look for short horizontal flashes in a narrow column on the sea, broadening into a smear on wet sand.

- **sRGB** · glitter 116 77 43 · off path 43 33 29 · sun 252 252 252
- **Light** · glitter / off path 7.45 ± 1.49
- **Scale** · glint spacing 9 ± 2.5 px

### [lit-swell](../reference/lit-swell.jpg) · Breaking waves

Frame the backlit breaker across the middle. The wave face runs from crest to trough, green where light gets through and nearly black under the curl.

- **sRGB** · green face 93 104 46 · shaded face 35 38 26 · crest 236 222 173
- **Light** · green face / shaded face 6.85 ± 1.37 · crest / green face 5.75 ± 1.15
- **Scale** · wave face height 208 ± 52 px

### [wind-spray](../reference/wind-spray.jpg) · Wind and spray

Follow the diagonal crest. The bright plume should thin into a translucent veil blowing to the right.

- **sRGB** · plume 232 231 230 · lee mist 166 164 166 · sea 82 91 105
- **Light** · plume / sea 7.66 ± 1.53 · lee mist / sea 3.56 ± 0.71
- **Scale** · spray depth 72 ± 18 px

## Wash and sand

### [swash-foam](../reference/swash-foam.jpg) · Swash and foam

Look down at the diagonal front. Check that holes vary in shape and the rim stays connected as it scallops across the sand.

- **sRGB** · foam 214 219 237 · clear water 139 131 117 · sand 148 133 124
- **Light** · foam / clear water 3.04 ± 0.61 · foam / sand 2.91 ± 0.58
- **Scale** · foam holes 11 ± 3 px · swash rim 17 ± 4.5 px

### [sand-caustics](../reference/sand-caustics.jpg) · Shallow water lighting

Look straight down through clear water. Fine threads of light should cross each other and bend over broader folds in the bed.

- **sRGB** · lit filaments 128 109 76 · sand 103 87 56
- **Light** · lit filaments / sand 1.63 ± 0.33
- **Scale** · caustic cells 11 ± 3 px · light threads 2 ± 1 px

### [wet-sand-sheen](../reference/wet-sand-sheen.jpg) · Draining sand

Look along the shore. The warm cloud reflection should break up in the film and fade to matte brown towards the bottom.

- **sRGB** · cloud image 192 169 139 · sky image 133 138 145 · drained sand 99 84 76
- **Light** · cloud image / sky image 1.66 ± 0.33 · sky image / drained sand 2.65 ± 0.53
- **Scale** · reflected cloud width 51 ± 13 px

### [dry-sand-ripples](../reference/dry-sand-ripples.jpg) · Dry sand

Skim the surface in raking light. Check the forks in the shadow bands and how their spacing contracts into the distance.

- **sRGB** · ridge 143 112 76 · trough 101 81 63
- **Light** · ridge / trough 1.93 ± 0.39
- **Scale** · ripple spacing 106 ± 26.5 px

## Rock and debris

### [wet-rocks](../reference/wet-rocks.jpg) · Rock wetness

Face into the sunset. Check the thin gold streak on the low wet ledge against the dark blocks and blue wash.

- **sRGB** · rock 18 19 18 · rim 207 154 96 · sea 111 118 127
- **Light** · rim / rock 63.66 ± 12.73 · sea / rock 28.82 ± 5.76
- **Scale** · lit rim 3 ± 1 px

### [rock-life](../reference/rock-life.jpg) · Intertidal rock

Look across the shelf for pale encrustation in broken horizontal bands above hanging brown weed.

- **sRGB** · pale crust 187 183 176 · weed 126 100 67 · bare rock 116 113 110
- **Light** · pale crust / weed 3.03 ± 0.61
- **Scale** · crust band 11 ± 3 px

### [shells-pebbles](../reference/shells-pebbles.jpg) · Beach scatter

Look down at the scatter. Check the scale of the pale valves against the grains and how their edges disappear into the sand.

- **sRGB** · shell 211 219 213 · sand 159 126 75
- **Light** · shell / sand 2.73 ± 0.55
- **Scale** · shell width 52.5 ± 13 px
