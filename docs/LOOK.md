# Beach look studies

Pick the closest view below. Match the horizon, lens, light direction and distance to the subject before judging the numbers. Use the same aspect ratio as the photograph. A cell seen from the bluff cannot be compared to one at your feet.

With Node 26, run `npm ci` at the repository root. For example, with a captured PNG of the advancing wash:

```sh
node scripts/look.mjs measure foam frame.png
node scripts/look.mjs compare foam frame.png beside.png
```

The first prints JSON. Read each row as target ± tolerance in the given unit, the frame's value, and an inclusive `within` verdict. A miss is a successful measurement. Bad arguments or a non-PNG input give an error. Run without arguments to see the study names.

The second writes a **new** PNG. Open at 100% and pan. The photo is on the left and the untouched frame on the right, aligned at the top with transparent padding underneath the shorter image. Check the silhouette, variation and direction of the features as well as their sizes. A repeated pattern can pass the numbers and still look wrong. For scene review use full-size [GPU captures](../AGENTS.md) for each device and inspect motion separately.

The [full-size foam example](foam-pair.png) puts the study beside a PNG decoded from the same photo. The two sides should be identical. To reproduce it, generate that PNG and run the commands above.

```sh
node --input-type=module -e "import sharp from 'sharp'; await sharp('reference/swash-foam.jpg').png().toFile('frame.png')"
```

## Field guide

[studies.json](studies.json) is the numeric part of this spec and the input to both commands. Each study gives the exact file and dimensions, owner, sample boxes, measured values, tolerances and detection parameters. [Sources and licences](../reference/SOURCES.md) travel with the photos.

| Study | Scene owner | What to line up and judge |
|---|---|---|
| [foam](../reference/swash-foam.jpg) | Swash and foam | Look down the incline. Compare the openings behind the advancing edge and the thickness and scalloping of the last white rim. |
| [ripples](../reference/dry-sand-ripples.jpg) | Sand relief | Look along the ridges. Follow the spacing of the dark lee slopes across the middle and how it contracts with distance. |
| [mirror](../reference/wet-sand-sheen.jpg) | Backwash and drainage | Stand at the wash and look along the strand. Look for the height of the reflected cloud on the right and the transition to dull brown sand below it. |
| [headland](../reference/postcard-golden-hour.jpg) | Shore layout | From the bluff, check the bright surf band against the curved beach and darker headland. |
| [glitter](../reference/open-sea-glitter.jpg) | Sea reflections | Face the low sun. Look for broken horizontal slivers under it, widening toward the viewer. |
| [dusk](../reference/sky-golden-hour.jpg) | Sky and haze | Centre the setting sun. Check the spread of warm glow below the cool sky and how little of it remains in the sea. |
| [shore](../reference/shore.jpg) | Shore composition | Stand at eye height in the swash at El Matador. Check the dark rock against pink wash, thin curving edge and open horizon. |
| [caustics](../reference/caustics.jpg) | Shallow refraction | Look down through the clear sheet. Compare thread thickness and cell width above the diagonal wash edge. The tiny paired samples straddle a single filament. |
| [rocks](../reference/rocks.jpg) | Wet rock shading | Face the setting sun at El Pescador. Keep the rock core dark with a thin bright upper rim. This long exposure softens the moving water. |
| [swell](../reference/swell.jpg) | Wave transmission | Look across open water at sunset. Check the green face under the lip, the dark foot and the spray catching gold. |
| [clouds](../reference/clouds.jpg) | Cloud shadows | Use the aerial view to isolate shadow footprints. Compare the dark patch left of centre below the low cloud with the brighter sea beneath it. |
| [overcast](../reference/overcast.jpg) | Diffuse sky and water | Crouch to water level. Check the height of the dark breaker between the flat grey sky and the near sheet. |
| [wind](../reference/wind.jpg) | Wind and spray | Look across the ledges. Compare the spray plume and short whitecaps behind it, then check the wash spilling through the rocks. |
| [strand](../reference/strand.jpg) | Shell detail | Look straight down. Compare the lit band of the central shell with the dark gaps, ridges and overlapping edges. |
| [pebbles](../reference/pebbles.jpg) | Sand inclusions | Look down the beach. Check the width of the dark core of the blue stone in the lower centre-left and the way its outline disappears into sand. |
| [intertidal](../reference/intertidal.jpg) | Rock encrustation | Inspect the lower left. Follow the spacing of lit barnacle lips across the rock and compare with the glossy olive wrack above. Ignore the feather. |
| [storm](../reference/storm.jpg) | Rough offshore sea | Look past the rocks to the breaking crest against the squall. Check the depth of the white water and the irregular succession of peaks behind it. |

## Measurement recipe

Use the checked-in JPEG decoded to sRGB as the reference. For measurement only, sharp resizes the full PNG to the study's width and height with `fit: fill`, flattening any transparency on black. Boxes are `[left, top, width, height]` in that grid, from zero at top left. Lengths are projected pixels at this scale, not estimates of physical size. If the shot changes shape, the resize stretches it.

* **Colour** is the arithmetic mean of each 8-bit sRGB channel in the named region rounded to the nearest integer. All three channels must be within 16 levels.
* **Light** is the mean of per-pixel linear luminance Y. For each sRGB channel s in 0–1, use s / 12.92 through 0.04045 and ((s + 0.055) / 1.055)^2.4 above it. Y = 0.2126 R + 0.7152 G + 0.0722 B in linear light. Divide the numerator region's mean by the denominator's. A zero denominator yields `null` and fails. Store ratios and their 20% margins rounded to three decimals.
* **Shape and scale** use consecutive pixels along every row (`x`) or column (`y`) of the feature box, scanning right or down. Keep light runs at or above the specified Y threshold or dark runs below it. Discard runs shorter than `min`. Use the median, averaging the middle two for an even count. A missing sample set scores zero. Margins are 25% of the reference length rounded to a whole pixel, at least one pixel.

| Statistic | Samples for the median |
|---|---|
| `chord` | Length of each run bounded at both ends inside the scan. This cuts across openings without assuming round cells. |
| `spacing` | Centre-to-centre distances of consecutive retained runs in the same scan, excluding clipped runs as for chords. |
| `longest` | Longest run on each line, including clipped ends. Count zero on empty lines. |
| `last` | Length of the final run on each line, including clipped ends. Count zero on empty lines. This isolates the seaward foam's leading edge against bare sand. |

The margins are review choices. They allow modest changes in exposure and more variation in irregular shapes. Targets themselves are measured, so self-comparison should reproduce them even before applying those margins.
