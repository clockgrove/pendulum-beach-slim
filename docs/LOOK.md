# Measuring the beach

Pick a study for the part of the [scene](BRIEF.md) under review. Open its photograph from
[the catalogue](../reference/SOURCES.md) and match the camera, crop, light and **placement** of the
features before taking a full-size PNG. Use the same aspect ratio and, ideally, the same pixel dimensions.
A displaced crest can miss its sample altogether. Use individual studies for material and lighting passes.
The photos span different places, weather and viewpoints.

From the repository root, install the locked dependencies once and substitute your PNG for `frame.png`.

```sh
npm ci
node scripts/look.mjs measure swash-foam frame.png
node scripts/look.mjs compare swash-foam frame.png pair.png
```

- `measure` prints the target, tolerance, frame value and verdict for every check. Exit 0 means every
  check passed, 1 means at least one missed, and 2 signals a command or input error. It measures alpha
  over black. An empty sample, zero ratio denominator or absent feature reads as `missing` and fails.
- `compare` needs a new PNG path. It puts the photo on the left and the frame on the right at native
  size, top aligned, preserving alpha and padding below with transparent pixels. Each input is limited
  to 40 million pixels and the full comparison to 80 million. Open at 100% on the target device.
  Check whether the foam branches and tears, whether the highlights follow the water and whether the
  textures repeat. A median can match even on a perfectly regular pattern.
- To reproduce the calibration, run `node --test test/look.test.mjs`. It decodes each JPEG to a
  lossless PNG and checks the command output at the precision of the stored targets.
  [Example comparison](swash-comparison.png) shows the swash photograph beside its own PNG decode.
  Motion, sound and the quality of a rendered scene need separate review.

## Studies

Each name opens the photo. The colour swatches are encoded sRGB in hex. Ratios give the first region's
mean luminance divided by the second's. Feature sizes are in **reference pixels**, measured horizontally
(↔) or vertically (↕). Width means the span along the indicated axis, even for a sloping edge.
[look.json](look.json) holds the sample boxes, thresholds, minimum run lengths and exact tolerances.

| Study and scene owner | Match this framing | Colour samples | Light ratio | Feature size |
| --- | --- | --- | --- | --- |
| [swash-eye](../reference/swash-eye.jpg) · Shoreline camera | Look out from the wash at Malibu. Horizon about 41% down, figure near centre, dark rock below. Standing height inferred from perspective. | sky #b67d6d, wash #d8957d, rock #0f0d0b | sky/wash 0.66 | Lower-left dark swash line ↕ 4, foreground ripple spacing ↕ 11 |
| [swash-foam](../reference/swash-foam.jpg) · Swash and foam | Look down obliquely. Water upper left, pale lace across the centre, bare sand lower right. | foam #cfd4e4, water #6a6963, sand #928378 | foam/water 4.67, foam/sand 2.78 | Dark openings in the lace ↔ 12, bright leading rim near the centre ↕ 14 |
| [caustics](../reference/caustics.jpg) · Shallow water lighting | Look down through clear water. Match the broad net at upper left, away from the fine ripples near the edge. | focus #efdbad, sand #80704e | focus/sand 4.17 | Cell spacing between bright strands ↔ 92 |
| [wet-sand-sheen](../reference/wet-sand-sheen.jpg) · Draining sand | Square frame with the horizon high. Place the warm cloud reflection right of centre and matte sand at the foot. Both sky and cloud samples are reflections. | cloud #c0a88a, sky #8b8581, matte #5d4e45 | cloud/sky 1.68, sky/matte 3.02 | Bright streaks within the reflected cloud ↔ 19 |
| [dry-sand-ripples](../reference/dry-sand-ripples.jpg) · Dry sand | Raking light across receding crests. Match their convergence through the upper third. | sunny #9b7a53, lee #7a634d | sunny/lee 1.57 | Spacing of dark lee slopes ↔ 101.5 |
| [wet-rocks](../reference/wet-rocks.jpg) · Waterline rocks | Face the low sun. Keep the large wet rock at lower right and a small exposed crown just beyond it. | rock #1d1811, wash #785a4a, sea #b57d5b | wash/rock 11.51 | Small dark crown near the right edge ↔ 69 |
| [barnacles](../reference/barnacles.jpg) · Intertidal rock | Fill the lower-left corner with a colony beside glossy weed. Line up the isolated cup on the stone above the cluster. | colony #8e8571, stone #727466, weed #393e28 | colony/stone 1.66 | Dark lid inside the pale cup ↔ 26.5 |
| [shore-detail](../reference/shore-detail.jpg) · Shore debris | Overhead close-up of pebbles. Centre the orange ribbed shell just below and left of a white shell. | shell #dbb79a, pebble #534344 | shell/pebble 7.72 | Orange shell across its middle ↔ 180 |
| [golden-swell](../reference/golden-swell.jpg) · Open sea swell | Horizon about 43% down. Keep golden water on the left, a green crest in the middle and deeper blue at right. | crest #205254, deep #104872, gold #b0a388 | crest/deep 1.12, gold/crest 5.5 | Dark wave face below the central crest ↕ 38 |
| [open-sea-glitter](../reference/open-sea-glitter.jpg) · Water reflections | Centre the sun above the horizon at the upper third. Sample the glitter on open water above the shore break. | glitter #744d2b, sea #312928, sun #fcfcfc | glitter/sea 5.34 | Individual bright streaks ↔ 3 |
| [sky-golden-hour](../reference/sky-golden-hour.jpg) · Sun and sky | Face the low sun, centred just above the mid-frame horizon. Match the blue upper sky and peach halo. | highSky #6e93a2, halo #fee9a7, sea #3c4242 | halo/highSky 3.07, highSky/sea 4.86 | Bright core of the solar disc ↔ 24 |
| [postcard-golden-hour](../reference/postcard-golden-hour.jpg) · Coastal composition | From a high bluff, frame the curving shore from lower left to centre with the low sun outside the left edge. | highSky #7489a7, haze #feefc0, sea #86817e, beach #6b5851 | haze/highSky 3.57, sea/beach 2.11 | Distant bright surf lines ↕ 2 |
| [cloud-shadows](../reference/cloud-shadows.jpg) · Cloud shadows on water | Aerial view across broken clouds. Match the broad shadow below the right-hand bank and the sunlit lane beside it. | sunlit #ead7b5, shadow #546278, cloud #aeaaa5 | sunlit/shadow 5.84 | Dark sea patch ↕ 90 |
| [overcast](../reference/overcast.jpg) · Overcast lighting | Give the grey sky just over half the frame, with the bright patch above centre-left and open sea on the left. | sky #6c767a, sea #455358, sand #6b615c | sky/sea 2.2 | Bright patch in the cloud cover ↔ 238 |
| [windy-sea](../reference/windy-sea.jpg) · Wind-driven surf | Fill the frame with a breaker. Align the translucent face on the right between windblown spray and whitewater. | spray #718ea9, crest #316971, trough #092f3d, whitewater #c6cacb | spray/crest 2.14, crest/trough 5.04 | Steep dark wave face ↕ 155.5 |

## How to read and repeat a measurement

1. Each region is `[x, y, width, height]` from the JPEG's top left. Right and bottom edges are exclusive.
   Scale **each edge** by the frame/reference dimension on that axis and round to the nearest pixel
   edge (ties up). The command samples the resulting rectangle directly. It does no feature alignment.
2. **Colour** is the arithmetic mean of each 8-bit sRGB channel. Store the nearest integer for each
   channel. Allow ±12 per channel, about 5% of the available range, to accommodate modest grading changes.
3. **Light** uses each pixel's linear relative luminance. Divide each channel by 255 to get `c`.
   Use `c / 12.92` for `c ≤ 0.04045`, otherwise `((c + 0.055) / 1.055)^2.4`. For the resulting
   linear channels take `Y = 0.2126 R + 0.7152 G + 0.0722 B`. Average Y within each region before
   dividing the two means. Store two decimal places. Allow ±20% of the stored ratio rounded to two
   decimals, so high-contrast pairs have more room in absolute terms.
4. **Scale** uses the same Y. For axis `x`, scan every row of the box. For `y`, scan every column.
   Mark contiguous runs at or above `threshold` for `light`, below it for `dark`. Discard runs touching
   either end of the scan and those narrower than `minWidth` (default 0). This removes clipped features
   and can screen out individual grains. Take either run length (`width`) or centre-to-centre distance
   between consecutive surviving runs on the same line (`spacing`). Convert all lengths, including
   those used for filtering, to reference pixels by multiplying by reference/frame size on that axis.
   Pool the samples across lines and take the median, averaging the middle two for even counts.
   Allow ±25% rounded to whole pixels (ties up), at least 1 px, for irregular shapes and pixel sampling.

For example, in `swash-foam` a dark run below Y 0.4 in the lace counts from 5 px wide.
The target is 12 ± 3 px. Separately the edge box picks up bright runs at Y 0.55 or higher from
6 px wide, with a target of 14 ± 4 px. A broad solid white sheet would lose the openings.

These are review tolerances chosen for the scene. Each stored tolerance is an absolute amount.
The command compares unrounded frame values to the fixed targets, including both limits.
Use the numbers to find differences, then inspect the pattern and its context at full size.
