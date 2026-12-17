# Colour

A clip's colour is one effect, `grade`, in its `effects` in `project.json`.
The agent sets it with `edit` and the person with the workspace's colour tab,
so both edit the same grade, and every change is a version. `packages/grade`
bakes the whole grade into one `.cube` (33 points a side, 65 with a hue
curve), and `render`, `scopes` and
the page's still all apply that file with the same filter. What the page
shows is what the render makes.

`color` and `lut` stay in the catalog for projects that already use them.
New grades use `grade`.

## 1. The settings

Every setting is optional. One left out is the identity: the input is
`rec709` and every number is at its default. `effects` lists them all with
their ranges; `packages/grade/src/index.ts` (`GRADE_RANGES`) is the source.

| Setting | Range, default | What it does |
|---|---|---|
| `input` | `rec709`, `slog3`, `vlog`, `clog3`, `logc3`, `applelog`; `rec709` | The camera's log curve and gamut. `rec709` does nothing. Nothing guesses it from the file |
| `exposure` | −5 to 5 stops, 0 | In linear light: +1 doubles it |
| `temperature`, `tint` | −100 to 100, 0 | Warmer or cooler; magenta or green. Luma is kept |
| `liftR/G/B/M` | −1 to 1, 0 | Raises the blacks, leaving white: `v + lift × (1 − v)` |
| `gammaR/G/B/M` | 0.2 to 5, 1 | Above 1 lifts the mids: `v^(1/gamma)` |
| `gainR/G/B/M` | 0 to 4, 1 | Scales: `v × gain` |
| `offsetR/G/B/M` | −0.5 to 0.5, 0 | Adds: `v + offset` |
| `contrast`, `pivot` | 0 to 3, 1; 0 to 1, 0.5 | `(v − pivot) × contrast + pivot` |
| `curve`, `curveR/G/B` | up to 16 points, `""` | `"0/0 0.5/0.58 1/1"`, x rising, as ffmpeg's `curves` writes them. A smooth curve through the points that never overshoots (Fritsch-Butland). The master curve runs before each channel's |
| `cdlSlopeR/G/B`, `cdlOffsetR/G/B`, `cdlPowerR/G/B`, `cdlSat` | 0 to 4, 1; −1 to 1, 0; 0.1 to 4, 1; 0 to 4, 1 | ASC CDL v1.2, clamped: `clamp(v × slope + offset)^power`, then `clamp(y + sat × (v − y))` about Rec.709 luma `y` |
| `highlights`, `shadows`, `whites`, `blacks` | −100 to 100, 0 | Lumetri's tone sliders: one curve `T` on Rec.709 luma (below) |
| `shadowA/B`, `midA/B`, `highA/B`, `zoneBalance` | −0.1 to 0.1, 0; −1 to 1, 0 | Colour wheels: `a += Σ w·zoneA`, `b += Σ w·zoneB` in Oklab, L kept, `w` the zones' weights `(1 − x)², 2x(1 − x), x²` with `x = L^(2^−zoneBalance)`. Split toning is the shadow and highlight wheels |
| `hueHue`, `hueSat`, `hueLuma`, `lumaSat`, `satSat` | up to 16 points, `""` | Resolve's secondary curves in OkLCh (below). y 0.5 is no change; hue curves wrap round |
| `vibrance` | −100 to 100, 0 | OkLCh chroma `C × (1 + v/100 × (1 − min(1, C/0.32))² × (1 − 0.7 s))`, `s = max(0, 1 − |hue − 45°|/25°)`: dull colours most, skin's hue at 30% |
| `saturation` | 0 to 3, 1 | About Rec.709 luma; 0 is black and white |
| `lut`, `lutMix` | `""` or a library name; 0 to 1, 1 | A `.cube` of any size from `<home>/luts`: imported with `color_lut`, or a match's. A missing one is an error naming it |
| `look`, `lookMix` | `""` or `clean`, `punchy`, `warm-film`, `teal-orange`, `faded`; 0 to 1, 1 | One of the color-grade playbook's LUTs, mixed in |
| `grain`, `halation`, `bloom`, `vignette`, `diffusion`, `sharpen` and their shape settings | see `effects` | Finishing, after the LUT (§7). 0 turns each off |

`GRADE_ABOUT` in `packages/grade/src/about.ts` says what each one does in a
line.

**The tone curve** (`tone.ts`) is three monotone maps one after the other,
so it's monotone at every setting: `t = y + 0.9s·y(1 − y)³ + 0.9h·y³(1 − y)`
(shadows `s`, highlights `h`, each ±1 at ±100; the ends kept, at most
±0.095, slope at least 0.1), then `t + b(1 − t)³` and `t + w·t³` (blacks
`b`, whites `w`, ±0.1 at ±100: the end moves by up to 0.1, y 0.5 by an
eighth of that). A colour is scaled by `T(y)/y`, which keeps its hue
exactly; below luma 0.05 it blends to `c + T(y) − y`, so blacks can lift
black.

**The secondary curves** (`secondary.ts`) all read the colour as it came
in, `L₀, C₀, h₀`, with `f(x)` the curve and x 0 to 1:
`h = h₀ + (hueHue(h₀/360) − 0.5) × 120°`,
`C = C₀ × 2hueSat(h₀/360) × 2lumaSat(L₀) × 2satSat(min(1, C₀/0.32))`,
`L = L₀ + (hueLuma(h₀/360) − 0.5) × 0.4 × min(1, C₀/0.1)`. Hue curves are
the points repeated one turn either side through the same never-overshooting
curve. The wheels, these curves and vibrance are one trip into Oklab: the
colour goes in clipped to 0–1, and one pushed out of gamut comes back with
its chroma bisected down until it fits, its hue kept.

Measured on a dull orange (OkLCh 0.58, 0.023, 61°) scaled to luma y, each
setting at its strong end:

| Setting | Δ luma at y 0.1 / 0.5 / 0.9 | Hue shift at 0.5 |
|---|---|---|
| `shadows` ±100 | ±0.066 / ±0.056 / ±0.001 | 0.00° |
| `highlights` ±100 | ±0.001 / ±0.056 / +0.055, −0.066 | 0.00° |
| `blacks` ±100 | ±0.073 / ±0.012 / 0.000 | 0.00° |
| `whites` ±100 | 0.000 / ±0.012 / +0.061, −0.073 | 0.00° |
| `cdlSat` 0 / 4 | 0.000 / 0.000 / 0.000, −0.044 | grey / −2.5° |
| `shadowB` ±0.1 | ΔE2000 3.7–16.1 / 5.0–6.1 / 0.2 | +12.6°, −48.6° |
| `highB` ±0.1 | ΔE2000 0.5 / 8.6–11.1 / 9.8–20.3 | +17.1°, −109.5° |
| `vibrance` ±100 | ΔE2000 1.0 / 4.1–4.7 / 3.0–6.0 | 0.00° |
| `hueHue` y 0 / 1 | ≤ 0.007 | −60° / +60° |
| `hueLuma` y 0 / 1 | −0.010, +0.010 / ∓0.050 / −0.091, +0.096 | 0.00° |

M is master. A wheel's channel and its master add (lift, offset) or
multiply (gamma, gain).

## 2. The order

Fixed, with no nodes:

1. The input: the camera's log to scene-linear light (grey at 0.18), its
   gamut to Rec.709 primaries. For `rec709`, the signal to light with gamma
   2.4, and only when exposure, temperature or tint needs light.
2. Exposure, temperature and tint, in linear light.
3. The display transform, for a log input only: `x(1 + x/36)/(1 + x)`, so
   scene light 6 (5 stops over grey) is white, then gamma 1/2.4. Grey comes
   out at 0.46. A `rec709` input goes straight back with gamma 1/2.4.
4. The ASC CDL.
5. Lift, gain, gamma, offset, then contrast about the pivot.
6. Highlights, shadows, whites and blacks.
7. Curves, then the colour wheels, then the hue and saturation curves.
8. Vibrance, then saturation, then everything is clipped to 0 to 1.
   The wheels, the hue and saturation curves and vibrance are one trip
   through Oklab, with the gamut fitted on the way out.
9. The library LUT, mixed by `lutMix`, then the look, mixed by `lookMix`.
10. The finishing filters, after the LUT (§7).

Steps 1 to 9 are the LUT. A new setting slots in between the old ones, so
a grade made before #560 bakes the same file it did.

A setting at its default is skipped, so the identity grade bakes an exact
identity LUT (a test checks it point by point).

## 3. The log inputs

Each is the maker's published decode formula and gamut primaries, written
out in `packages/grade/src/inputs.ts`. Nothing is downloaded. The 3×3 matrix
to Rec.709 is worked out from the primaries (every gamut here has a D65
white). ffmpeg hands the LUT the file's video-range code value stretched to
0–1; Sony's, Panasonic's and ARRI's formulas take the code value over 1023,
so it's turned back first, while Canon's and Apple's take the 0–1 signal.

| Input | Curve, gamut | Grey (10-bit code value) | Decoded |
|---|---|---|---|
| `slog3` | S-Log3, S-Gamut3.Cine | 420 | 0.1800 |
| `vlog` | V-Log, V-Gamut | 433 | 0.1799 |
| `clog3` | Canon Log 3, Cinema Gamut | 351 | 0.1796 |
| `logc3` | ARRI LogC3 at EI 800, ARRI Wide Gamut 3 | 400 | 0.1800 |
| `applelog` | Apple Log, Rec.2020 | 0.4883 of the signal | 0.1800 |

D-Log, F-Log2, N-Log and Blackmagic Film are the same code with other
constants, and can come later. `slog3` is S-Gamut3.Cine only: footage shot
in S-Gamut3 (the wider one) decodes a little off in hue. Every curve
takes the file's code values, and a camera writes those as they are in a
file tagged full range too, so a log input is always read as video range
whatever its tag (`inputDecode`, #620): S-Log3's grey at code value 420
decodes to 0.178 from either tag, where read by the tag a full-range file
gave 0.186. The colour tab's live view is the browser's own decode, which
follows the tag, so on a full-range log file it's off by that much until
the still comes back.

**Is it log?** `footage.ts` (#577, ported from color-grade-ai's
`footage_type.py`) reads it from the picture's shape, and `scopes` reports it.
Four signs of log, on luma as lut3d sees it: blacks above 0.03, the 99th
percentile under 0.80, the 1st to 99th under 0.55 apart, mean purity `1 −
min/max` under 0.35. Under three of them it's Rec.709. With three or four and
the median past 0.52 of the way from the 1st percentile to the 99th, it's log:
a log curve spends its code values on the shadows, which no linear remap of
Rec.709 does (it stays at 0.45). With three or four and a median lower than
that, a very flat Rec.709 grade and underexposed log measure the same, so it's
ambiguous and the user says which. color-grade-ai's black sign is 0.06 on its
own synthetic log (the code value over 1023); as a player shows it, S-Log3 and
LogC3 black sit at 0.036, so that threshold called them Rec.709 from grey up.
The scene in `packages/grade/test/scenes.ts`, through each curve's inverse:

| Input | 2 stops under | 1 under | At grey | 1 over | 2 over |
|---|---|---|---|---|---|
| `slog3` | ambiguous | log | log | log | log |
| `vlog`, `logc3`, `applelog` | ambiguous | ambiguous | log | log | log |
| `clog3` | ambiguous | ambiguous | ambiguous | log | log |

The scene and its eleven defects in Rec.709 (casts, under, over, milky,
washed out, oversaturated), and the colour-bars fixture, all read Rec.709.

## 4. The LUT and the filter

`gradeLut` writes the `.cube` to `~/.mockingbird/cache/grades/` as
`mockingbird-grade-<hash>.cube`, the hash of its text, so a change to the
maths makes a new file. A grade is baked once a process, keyed by its
colour settings (not the finishing, which isn't in the LUT) and its library
LUT's contents, so a LUT saved again under its name bakes again. The files
are about 1 MB each (8 MB at 65 points), held to 256 MB like the render
caches (least recently used first, never one used in the last hour; a LUT
found again counts as used), trimmed after a render and, at most every 30
s, while the colour tab asks for LUTs (#620). Two bakes of one grade at once
each write their own part file; on Windows the second move fails with EPERM,
and since the file it lost to has the same text, its part is dropped.

`gradeFilter` puts it on the picture with the YUV matrix spelled out (Rec.2020
for `applelog`, Rec.709 for the rest), at 16 bits a channel, and back to
BT.709 YUV, labelled so. A grade with a hue curve (`hueHue`, `hueSat` or
`hueLuma`) bakes 65 points a side, read with tetrahedral interpolation; every
other grade bakes 33, trilinear, so a render made before #560 doesn't change.

How far the LUT is from `gradePixel` itself, ΔE2000 over 10⁵ seeded random
colours (p99, max), and the bake on this Mac (Apple Silicon) as of #560; since
#619 a point's bake has no array `map` or closure and makes the same bytes
about twice as fast (`rec709` 33³ 19 → 13 ms, `hueSat` 65³ 473 → 253 ms):

| Grade | 33³ trilinear | 33³ tetrahedral | 65³ trilinear | 65³ tetrahedral | Bake 33³, 65³ |
|---|---|---|---|---|---|
| Narrow hue curves (bumps 0.05 wide) | 2.59, 7.7 | 1.96, 8.1 | 1.09, 4.6 | **0.74**, 4.7 | 63, 402 ms |
| Broad hue curves | **0.85**, 5.6 | 0.81, 5.6 | 0.30, 5.3 | 0.29, 5.3 | 56, 407 ms |
| Every other new stage, `rec709` | **0.76**, 4.7 | 0.79, 4.7 | 0.31, 3.2 | 0.31, 3.5 | 94, 560 ms |
| Strong wheels and vibrance | **0.81**, 2.9 | 0.70, 2.8 | 0.31, 2.2 | 0.26, 2.2 | 65, 467 ms |
| Old `rec709` grade (gain, contrast, curve) | **0.39**, 1.7 | 0.37, 1.7 | 0.16, 0.8 | 0.14, 0.8 | 21, 161 ms |
| Every stage on, `slog3` | **6.19**, 22.9 | 5.19, 24.0 | 3.08, 14.4 | 2.26, 12.5 | 83, 526 ms |

A `hueLuma` bump of 0.4 stays over 1 at 33 points even 0.2 wide (1.18), so
any hue curve takes the fine LUT. A log input is over 1 at every size: its
decode is steep in the dark corner of the cube that random colours fill
and footage rarely reaches. The old `slog3` grade alone is 5.89 at 33³. An HDR source
is brought to SDR first ([MCP.md, HDR sources](./MCP.md#hdr-sources)), so grade it with
`input: rec709`.

## 5. Who uses it

- **`render`** asks the catalog for each clip's filter, as for every effect.
  A graded clip's graph has one `lut3d`.
- **`color_match` without a reference** balances a clip: settings fitted by
  grading it and measuring again ([COLOUR_BALANCE.md](./COLOUR_BALANCE.md)).
- **`scopes`** takes `grade`, the effect's settings without its name, and
  measures the picture through it, to check a grade before it's saved.
- **The agent** writes `{op: "set", id, effects: [...]}` with `edit`. `set`
  replaces a clip's whole `effects`, so it sends the clip's other effects
  too.
- **The page** sends the hand op `{op: "grade", id, grade}`
  (`workspace/hand-grade.ts`). It keeps the clip's other effects, replaces
  its `grade` with the settings that aren't the identity, and `null` takes
  the grade off. It's one version, refused while the agent works, like
  every change by hand. `Bar.grade` gives the page a clip's grade with
  every setting filled in, and `ThreadVideo.looks` the looks' names.
- **The still route** is the clip's `still` address with `&grade=<JSON>`
  (and `w`, up to 1280): the frame through the grade's filter, then scaled
  and made a JPEG in BT.601 full range, as a JPEG wants. The frame is
  decoded once for each clip, time and width (`workspace/stills.ts`
  `frame`): an HDR source (HLG, PQ) brought to SDR with render's own LUT
  first, made 16-bit RGB with the input's YUV matrix, scaled to 1.5 times
  `w` (a narrower source too: the finishing is sized for that width) and
  kept as a one-frame FFV1 `.mkv` in `<home>/cache/frames/`, apart from the
  stills. Each new grade of that moment runs only the LUT and the scale on
  it. The JPEGs are kept in `<home>/cache/stills/` by the frame and the
  filter, which names the LUT's hash. A bad grade is a 400.
- **The LUT route**, `GET /api/lut?grade=<JSON>` (`workspace/grade.ts`
  `lutOf`), answers the `.cube` the grade bakes to, the same file `render`
  and the still read, a match's LUT that isn't kept yet included (§11). Its
  ETag is the hash in the file's name, so asking again for a LUT the page
  has is a 304. The clip's own file comes from the `source` route, the
  still's address without `t`, under the still's rules and only for a
  video. The colour tab's live view (§11) plays both.

## 6. How close the still is

`apps/daemon/test/grade.integration.test.ts` grades colour bars with the
contrast taken out (`input: slog3`, a few settings, `warm-film`) through
`render` and through the still, and fails if they differ by a mean of more
than 2 in 255. They differed by 1.43 grading the full frame, and 1.45 from
the kept frame at 1.5 times the still's width. At the still's own width it
was 2.23: the filter's 4:2:0 step halves the colour of a small picture, so
the kept frame stays larger than the still. Grading the frame before
scaling it matters: scaling first gave 1.9 on the identity grade, grading
first 0.57. A second grade with every new group (CDL, tone, wheels, a hue
curve and so the 65-point tetrahedral LUT, vibrance and a library LUT)
differs by 1.14.

`apps/web/test/colour-engine.integration.test.ts` reads the picture the
page shows off its canvas and compares it with a frame of a full render
from the same page: 1.73.

A new grade's still, measured through `still()` on this Mac (Apple
Silicon), the median of 11 grades after the first:

| Source | Before (seek, decode, grade at full size) | Kept frame |
|---|---|---|
| 1080p H.264 | 127 ms | 62 ms |
| 2160p 10-bit HEVC | 407 ms | 75 ms |

About 40 ms of what's left is ffmpeg starting (20 ms) and reading the
`.cube` (20 ms). The first still of a moment also decodes it, so it costs
what it did before.

## 7. Finishing

`packages/grade/src/finish.ts` builds these as ffmpeg filters that go inside
the grade's filter, right after `lut3d`, on its 16-bit RGB (section 4). Each
effect is off at amount 0, and with all six off the filter is the one it was
before finishing existed, byte for byte. In order:

| Effect | What it does | Radius or size |
|---|---|---|
| Halation | the light above `halationThreshold`, blurred wider in red (1.4) than green (1) and blue (0.7), tinted from red toward yellow by `halationHue`, added back | `halationRadius` x width |
| Bloom | the light above `bloomThreshold` through Gaussians at 1, 2 and 4 sigma, weighted 1, 0.5, 0.25, screened on | `bloomRadius` x width |
| Diffusion | the picture mixed toward a blur of itself, most where it's bright | `diffusionRadius` x width |
| Vignette | the picture times a gain in light, so `(1 + amount x mask)^(1/2.4)` on the signal; the mask is a closed form of the pixel's place, drawn at an eighth of the size | `vignetteSize`, `vignetteFeather`, `vignetteRoundness` |
| Grain | fixed-seed noise round grey, blurred to the grain's size, added in proportion to 4x(1-x) | `grainSize` px at 1080p, scaled by width |
| Sharpen | an unsharp mask on the luma, last | kernel scales with width |

Amount 1 of grain is a standard deviation of 0.1 at mid grey, and 0.19 of
that at levels 0.05 and 0.95. `grainColor` shifts it from luma noise (the same
in all three channels) to colour noise at the same total.

Every graph label starts with the caller's tag (`c0g0` for clip 0's first
effect; `s` for the workspace's still), so two clips in one graph never share
one, and nothing changes between runs: two renders of a project give
identical frames. The width a radius goes by is the picture's: the clip's
size for a render, and 1.5 times the still's width for the workspace's still.

Measured on 10 s of 1080p (a Blender open-movie clip, x264 veryfast), time
added to the 3.4 s the plain grade takes, at each effect's strongest:

| Halation | Bloom | Diffusion | Vignette | Grain | Sharpen | All six, middle |
|---|---|---|---|---|---|---|
| 2.9 s | 8.3 s | 4.6 s | 2.6 s | 5.9 s | 2.2 s | 22.4 s |

`blend`'s expressions run about 100 times slower than its modes, so the
vignette and the grain use multiply, addition and subtract.

## 8. Reference match

A reference, a clip or a still from a film, and a clip become a grade that
gives the clip the reference's look (#561). `matchSamples` in
`packages/grade/src/match.ts` does the maths on frames; `matchFiles` in
`apps/daemon/src/colour/match.ts` reads up to 60 reference frames spread
over its shots, cut by `scdet` at threshold 10, and 30 of the clip through
`correction(base)`, in 16-bit RGB. It saves the LUT it makes to the library.

Since #574 a global match comes first: black point, median, white balance,
colourfulness, the background's colour in shadows, midtones and highlights,
and skin moved toward the reference's in a closed loop. The steps below
then run as a residual, mixed in only as far as they bring the clip closer
without banding its dark gradients or greying its vivid colours, and tone
isn't matched between log and Rec.709. The result's `notes` say what was
left out. See [COLOUR_MATCH.md](./COLOUR_MATCH.md).

1. **Read the look apart from the content** (`estimate.ts`). Pixels in
   Oklab, weighted by k-means (k 12) so no one colour rules. For each shot
   and for the whole reference it reads black, white, median and contrast
   of L, the neutral line, chroma's second moment about that line per zone,
   and skin's hue. The neutral line is the tint grey has in shadows, mids
   and highlights, found by reweighted least squares from the low-chroma,
   darkest and brightest pixels. Each cue takes the whole reference's
   value, shrunk toward no change by how far the shots stray from it: `θ = n + (m − n)·d²/(d² + k·s²)`, `k` from 0 to
   16 with `contentTolerance`. That shrink factor is the cue's `confidence`.
2. **Move the clip in closed form** (`transfer.ts`): L by histogram
   specification, smoothed, made non-decreasing and held to slopes 1/6 to
   6. Then the neutral line moves from the clip's to the reference's,
   chroma about it goes through a 2×2 Monge-Kantorovich map per zone, and
   skin is held within `skinLock` degrees.
3. **Refine on the palettes** (`match-refine.ts`): unbalanced Sinkhorn
   between 128 clusters of each, kept only if it lowers the
   cluster-balanced sliced distance.
4. **Fit a 33³ LUT** (`lattice.ts`): lattice regression, the closed form as
   the prior where the clip has no colours, `smoothness` setting the
   Laplacian's weight from 1e-4 to 1e-1, 17³ then 33³. A fold raises it
   tenfold, up to three times. A refined fit that folds is dropped for the
   unrefined one, and the closed form alone is the last resort.
5. **Read it back as settings** (`fit.ts`, `editable` mode): zone wheels
   and lift, gamma, gain and offset from the LUT's grey axis by
   Levenberg-Marquardt through `gradePixel` itself, the rest of the tone as
   at most 16 curve points, saturation, and hue curves from 24 hue bins.
   What they can't say is a residual LUT. `exact` keeps the LUT alone.

`strength` scales the settings toward the identity and is the LUT's
`lutMix`. The result's `residual` is ΔE2000 between the settings alone and
the whole match. `checks` describe the match LUT. Grey must stay in order
and no cell may turn inside out, counting only cells that land inside 0-1,
since the render clips the rest onto the gamut's edge.

Two limits. When most of a picture is clipped, as in colour bars, its
neutral line and chroma cues fade out, because the few unclipped pixels left
are a biased sample. And one shot can't vote against its own content, so a still of a sand dune reads as a warm grade unless
`contentTolerance` has other shots to compare.

On 10 s of a Blender open movie (Tears of Steel, CC-BY 3.0) with each free
look as the reference, a match took 7 to 8 s. About 4 s of that is the
before and after `compare` (section 9). The sliced distance to the
reference fell from 0.4 to 2.3 JNDs to 0.14 to 0.54.

The test that matters is a different film's look on a different clip: a
NASA interview and the colour-bars fixture matched to Tears of Steel.
Before #574 the interview's blue suit went grey and its near-black
backdrop banded. [COLOUR_MATCH.md](./COLOUR_MATCH.md#6-results) has the
numbers and stills, before and after.

## 9. Scopes and match metrics

Built in #564 ([COLOUR_PLAN.md F4](./COLOUR_PLAN.md#f4-scopes-and-match-metrics-564)).

`read(samples)` and `compare(clip, reference, paired)` in
`packages/grade/src/metrics.ts` measure in Oklab. Each set of samples is
cut to at most 65,536 pixels, drawn with seed 1, so the same frames give
the same numbers; 60 + 30 frames of 256-wide 720p film compare in about
2.1 s on an M4 Mac.

| Metric | How |
|---|---|
| `sw`, `swTone`, `swColour` | Sliced W2 over 64 Fibonacci-sphere directions (64 over half the circle for a, b), 256 quantiles each, times √dim so a whole cloud moved by d reads d; in JNDs of ΔE_OK 0.02 |
| `swGrade` | The same after a systematic resample that gives each k-means cluster (k 12, seed 1) the square root of its share |
| `tone` | W1 and Kolmogorov-Smirnov on L; `curveDist` is W1 with the medians lined up |
| `zones` | Means under `zoneWeights`; Δhue is counter-clockwise positive |
| `skin` | Pixels on the skin locus (`isSkinRgb`, below), 1% of the picture at least in both |
| `palette` | k-means k 6, seed 1; EMD solved exactly (successive shortest paths) with ΔE2000 cost; unmatched over ΔE2000 10 |
| `colourfulness` | Hasler and Süsstrunk's M on 0-1 display RGB |
| `de00` | Paired only: ΔE2000 per pixel over the same draw |

**Skin** (`colour.ts`, ported from color-grade-ai's `grade_metrics.py`, #576)
is an ellipse in BT.601 Cb and Cr (0-255) round (112, 149), 17 along the
line skin of every tone lies on and 8 across it toward flushed skin, 4.5
toward wood, khaki and amber, at luma 0.10 to 0.96. `scopes`' skin share, the
metrics, the match's skin cue and its skin hold all use it. On twelve skin
tones and ten warm surfaces that aren't skin, it keeps 10 of the 12 (a light
flushed and a sunburnt tone fall just outside) and leaves out 9 of the 10 (a
dark brown sign gets in). The OkLCh box it replaced kept 11 and left out 7,
and `scopes`' old vectorscope test kept 12 and left out 3.

Six colours summarise footage well but not colour bars: on the fixture
clip, k-means splits eight bars differently in each picture, and the
palette reads 16 ΔE2000 apart where pixel by pixel it's 4.

`scopes` takes three more arguments; without them its answer is
unchanged. `detail: true` adds each RGB channel's 1st and 99th percentile
with where blacks and whites lean, `read`'s tone line and zone means, and
twelve 30° OkLCh hue sectors (pixels under 0.01 chroma left out).
`reference: { path, from?, to? }` reads 60 frames of a video or a still
and prints `compare` in words: per zone the hue turn toward a named hue
(when both sides have 0.02 chroma), chroma, a as greener or more magenta,
b as yellower or bluer, and L, each left out under a small threshold; with
the aims from COLOUR_RESEARCH.md §8. `images: true` writes waveform, RGB
parade, vectorscope with the skin-tone line at 123°, and histogram PNGs,
each averaged over the measured frames with `tmix`, to a new temp folder.

## 10. The LUT library and interchange files

`color_lut` (`apps/daemon/src/colour/files.ts`) is the way in and out. The
maths on text is `packages/grade/src/interchange.ts`. The library is
`<home>/luts/<name>.cube`, a name being lower case, digits and dashes; a
grade's `lut` names one. A match saves its LUT there as `match-<hash>`.

| File | Reads as | Notes |
|---|---|---|
| `.cube` | 33-point `.cube` in the library | Resolve's 1D shaper then the 3D table, `DOMAIN_MIN/MAX`, `LUT_1D_INPUT_RANGE`, a 1D-only file; any size, resampled by trilinear interpolation |
| `.3dl` | the same | Autodesk's: blue changes fastest. A header line of grid points is optional; the bit depth is the `Mesh in out` line's, else the largest value's (10, 12 or 16). A 12-bit file that never reaches 1023 reads as 10-bit |
| Hald CLUT `.png`, `.tif` | the same | Level `L` is `L³` pixels a side, `L²` points a channel, red fastest. `hald` writes the identity at level 8 (512 by 512) |
| `.cdl`, `.cc`, `.ccc`, `.edl` | `cdlSlopeR/G/B`, `cdlOffsetR/G/B`, `cdlPowerR/G/B`, `cdlSat`, one set per correction by its id | ASC CDL XML in any namespace (`urn:ASC:CDL:v1.2` and the older ones are read by their element names); an EDL's `*ASC_SOP` and `*ASC_SAT` lines are keyed by the event number. Values outside the settings' ranges are refused, naming the id |

An import to the library replaces a LUT of the same name. A CDL is returned,
not saved: put its settings in a clip's `grade`. `export` writes a grade's
colour part as a `.cube` (`size` 2 to 65, default 33; the finishing isn't in
it, and the reply lists what was left out), or its CDL as `.cc`, `.ccc` or
`.cdl`. A CDL holds only the ten CDL numbers, so a grade that sets anything
else is refused, naming it, unless `force: true` writes the CDL part alone.

**Hald round trip.** The identity image is 8-bit and made by us: ffmpeg's
`haldclutsrc` rounds some points down a step, so it isn't the identity at
8 bits. A Hald image that's 8-bit is read with each point at the value it was
made from, not at `k / (L² − 1)`. A strong grade (exposure, temperature,
contrast, saturation and gain) baked to `.cube`, put through ffmpeg's
`lut3d` on the 8-bit identity image and imported back, against the grade's
own 33-point `.cube`, over its 35,937 points:

| Reading each point at | ΔE2000 mean | p95 | max |
|---|---|---|---|
| `k / (L² − 1)` | 0.47 | 0.71 | 1.47 |
| the 8-bit value it was made from | 0.15 | 0.28 | 0.85 |

What's left is the 8-bit output. Resampling the 64-point table to 33 points
costs 0.016 mean and 0.46 max on its own.

## 11. The colour tab

Built in #566 ([COLOUR_PLAN.md F6](./COLOUR_PLAN.md#f6-colour-tab-566)): what
an agent does with the tools, a person does in the workspace's Colour tab,
and both write the same flat `grade`.

- **Controls.** Basic, Tone (highlights, shadows, whites, blacks, vibrance),
  Wheels, Zones (three wheels and the balance; a puck is Oklab a and b
  directly, unlike the RGB lift, gamma and gain wheels), Curves, Secondary
  (the five curves, a flat line at 0.5, hue wrapping round with no seam),
  CDL (the ten numbers), Finish (grain, halation, bloom, vignette,
  diffusion, sharpen) and Match. A LUT is picked from the library
  (`GET /api/threads/:id/colour` lists it with `listLuts`). Each control
  has a label and works from the keyboard.
- **Match.** Drop a picture or a video on the tab, or pick one of the
  project's sources or an earlier drop, and press Match. The engine
  (`workspace/colour.ts`) keeps a dropped file in the project's
  `references/` (a file ffmpeg can't read as a picture or video is refused
  and nothing is kept), runs `matchFiles` on the clip under the playhead
  with its saved grade, and answers with the grade, the confidence and how
  much closer the clip got, without the LUT's text. The match's LUT waits
  in `<home>/luts-pending` (`pendingLuts` in `colour/library.ts`), where
  the still is graded from, and reaches the library only once the grade is
  kept (#574). Each new match drops the pending LUTs older than a day and
  all but the newest 20. Keep copies the LUT into the library before it
  writes the grade, and takes the copy back if the write is refused, so
  both land or neither does. A LUT pruned since the match is refused with
  "Match again" and nothing is written. The page shows the matched still
  at once, the numbers in a few words, and a strength slider that matches
  again. Keep saves the grade as one `grade` hand op, one version; Discard
  puts back what was saved. The page names a reference by a path the
  engine listed and never sends its own. Like every hand change it is
  refused while the agent works.
- **Compare.** A wipe between the graded still and the clip as shot, or the
  reference, with a split that drags and moves with the arrow keys.
- **Live.** While the video plays, the clip under the playhead plays from
  its own file, muted and kept within a quarter second of the player,
  through the grade's LUT in a WebGL2 shader (`components/colour/live.ts`:
  a 3D texture read trilinearly) on a canvas over the player. Paused, the
  engine's still is shown again, as the reference. The live view is the
  LUT only: grain, halation, bloom, vignette, diffusion, sharpen and masks
  show in the still, not while it plays. Captions and texts aren't drawn in
  the live view. There's none over a render older than the timeline or of
  another video, and it steps aside under an insert that fills the frame. The browser decodes the file by
  its own colour tags where the engine always reads BT.709 (BT.2020 for
  Apple Log), so a mistagged file looks different live. Without WebGL2, or
  with a file the browser can't play, nothing is drawn over the video.

On the integration fixtures, the page's still against a full render of the
matched grade differs by a mean of 1.58 in 255 (target under 2); a plain
grade's still against its render by 1.73.
A frame of the live view read back off its canvas, paused 2 s into the
S-Log3 fixture with a look, differs from the engine's still by 3.05 in 255
(`apps/web/test/colour-live.integration.test.ts`, bound 4). Most of it is
the still's: against the exact LUT result (the frame decoded at 16 bits,
through the same `.cube`) the live view is 1.09 off and the still 2.71,
its 8-bit YUV and JPEG pulling red and blue down by about 1.8.
