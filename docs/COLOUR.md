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
| `temperature`, `tint` | −300 to 300, 0 | Warmer or cooler; magenta or green. 100 of `temperature` is a stop, of `tint` half one. The page's sliders and fields run to 100, and past it only for a value already there. Luma is kept |
| `rolloff` | 0 to 1, 0 | How much the three above fade toward white, as a camera's own curve does (`rolloff.ts`). At 1, what's burnt white stays white under `temperature` and `tint`; a lower `exposure` still greys it, by less. `color_grade` sets it to 1 with a `cast` or an `exposure`, unless the clip has one already. Nothing for a log input, whose display transform has its own |
| `liftR/G/B/M` | −1 to 1, 0 | Raises the blacks, leaving white: `v + lift × (1 − v)` |
| `gammaR/G/B/M` | 0.2 to 5, 1 | Above 1 lifts the mids: `v^(1/gamma)` |
| `gainR/G/B/M` | 0 to 4, 1 | Scales: `v × gain` |
| `offsetR/G/B/M` | −0.5 to 0.5, 0 | Adds: `v + offset` |
| `contrast`, `pivot` | 0 to 3, 1; 0 to 1, 0.5 | Spreads light and dark apart round the pivot: `(v − pivot) × contrast + pivot` |
| `curve`, `curveR/G/B` | up to 16 points, `""` | Brightness in to brightness out: `"0/0 0.5/0.58 1/1"`, x rising, as ffmpeg's `curves` writes them. A smooth curve through the points that never overshoots (Fritsch-Butland). The master curve runs before each channel's |
| `cdlSlopeR/G/B`, `cdlOffsetR/G/B`, `cdlPowerR/G/B`, `cdlSat` | 0 to 4, 1; −1 to 1, 0; 0.1 to 4, 1; 0 to 4, 1 | The ten numbers colourists send each other. ASC CDL v1.2, clamped: `clamp(v × slope + offset)^power`, then `clamp(y + sat × (v − y))` about Rec.709 luma `y` |
| `highlights`, `shadows`, `whites`, `blacks` | −100 to 100, 0 | Lumetri's tone sliders, each for one part of the brightness range. One curve on Rec.709 luma that never turns back (`tone.ts`) |
| `density` | 0 to 2, 0 | Film's colour: a vivid colour gets deeper and darker, not louder, and greys don't move (`density.ts`) |
| `shadowA/B`, `midA/B`, `highA/B`, `zoneBalance` | −0.1 to 0.1, 0; −1 to 1, 0 | Colour wheels: they tint the darks, the mids and the lights in Oklab, lightness kept (`secondary.ts`). Split toning is the shadow and highlight wheels |
| `hueHue`, `hueSat`, `hueLuma`, `lumaSat`, `satSat` | up to 16 points, `""` | Resolve's secondary curves in OkLCh (`secondary.ts`): change one hue, or one level of light or colour, and leave the rest. y 0.5 is no change; hue curves wrap round |
| `vibrance` | −100 to 100, 0 | More or less colour, dull colours most and skin's hue at 30% |
| `saturation` | 0 to 3, 1 | All colour alike, about Rec.709 luma; 0 is black and white |
| `lut`, `lutMix` | `""` or a library name; 0 to 1, 1 | A `.cube` of any size from `<home>/luts`: imported with `color_lut`, or a match's. A missing one is an error naming it |
| `look`, `lookMix` | `""` or `clean`, `punchy`, `warm-film`, `teal-orange`, `faded`; 0 to 1, 1 | One of the color-grade playbook's LUTs, mixed in |
| `warp` | up to 8 `from>to`, `""` | "This colour becomes that one", such as `"c48a7e>c58f72"` for a face, with what's near it (`warp.ts`) |
| `grain`, `halation`, `bloom`, `vignette`, `diffusion`, `sharpen` and their shape settings | see `effects` | Finishing, after the LUT (§7). 0 turns each off |

`GRADE_ABOUT` in `packages/grade/src/about.ts` says what each one does in a
line.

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
2. Exposure, temperature and tint, in linear light. With `rolloff`, a
   `rec709` picture is first taken out of the roll-off most cameras have, and
   put back through it after, and a white isn't taken past neutral.
3. The display transform, for a log input only: `x(1 + x/36)/(1 + x)`, so
   scene light 6 (5 stops over grey) is white, then gamma 1/2.4. Grey comes
   out at 0.46. A `rec709` input goes straight back with gamma 1/2.4.
4. The ASC CDL.
5. Lift, gain, gamma, offset, then contrast about the pivot.
6. Highlights, shadows, whites and blacks.
7. Curves, then film density, then the colour wheels, then the hue and
   saturation curves.
8. Vibrance, then saturation, then everything is clipped to 0 to 1.
   The wheels, the hue and saturation curves and vibrance are one trip
   through Oklab, with the gamut fitted on the way out.
9. The library LUT, mixed by `lutMix`, then the look, mixed by `lookMix`,
   then the colour warps.
10. The finishing filters, after the LUT (§7).

Steps 1 to 9 are the LUT. A new setting slots in between the old ones, so
a grade made before #560 bakes the same file it did. Grading in a log space
(ACEScct) was put off, since it would change the look of every existing grade.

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
in S-Gamut3 (the wider one) decodes a little off in hue. A camera writes
the curve's code values as they are under a full-range tag too, so log is
read as video range whatever the tag (#620).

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
are about 1 MB each (8 MB at 65 points), held to 256 MB (#620).

`gradeFilter` reads the picture as `inputDecode` says (Rec.2020 for `applelog`,
Rec.709 for the rest, a BT.601 file made BT.709 first, [RENDER.md](./RENDER.md)),
at 16 bits a channel, and back to BT.709 YUV, labelled so. A grade with a hue
curve (`hueHue`, `hueSat`, `hueLuma`) bakes 65 points a side, read tetrahedrally;
every other bakes 33, trilinear, so a render made before #560 doesn't change.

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

- `render`, `scopes`, the page's still and its live view all apply the same
  baked LUT, so they agree.
- `color_grade` writes a grade ([COLOUR_FILM.md](./COLOUR_FILM.md)), and so do
  the agent, with `edit`, and the person, with the Colour tab (§11).
- `edit`'s `set` replaces all of a clip's effects, so the agent sends the others
  too. The Colour tab changes only the `grade`.

## 6. How close the still is

A graded still may differ from the render by a mean of 2 in 255 at most.
`apps/daemon/test/grade.integration.test.ts` checks it on colour bars with the
contrast taken out: 1.79 for a log grade with a look, 1.64 with the tone sliders,
wheels, a hue curve and a library LUT as well.

The frame is kept at 1.5 times the still's width, graded, and only then scaled.
At the still's own width the first one is 2.07 off: the filter's 4:2:0 step
halves the colour of a small picture.

Keeping that frame also makes each new grade of a moment quick. A still on an
Apple Silicon Mac, the median of 11 grades after the first:

| Source | Seek, decode and grade at full size | From the kept frame |
|---|---|---|
| 1080p H.264 | 127 ms | 62 ms |
| 2160p 10-bit HEVC | 407 ms | 75 ms |

The first still of a moment costs what it did before.

## 7. Finishing

Six effects run after the LUT, as ffmpeg filters on its 16-bit RGB
(`packages/grade/src/finish.ts`), in this order. Each is off at 0. The cost is
the time added to 10 s of 1080p at the effect's strongest, where the plain grade
takes 3.4 s:

| Effect | What you see | Cost |
|---|---|---|
| Halation | a red glow round bright lights, as on film | 2.9 s |
| Bloom | a soft white glow round them | 8.3 s |
| Diffusion | the whole picture softened, its bright parts most | 4.6 s |
| Vignette | darker corners, or lighter ones | 2.6 s |
| Grain | film grain, strongest in the mids and the same on every render | 5.9 s |
| Sharpen | crisper edges | 2.2 s |

All six at half strength add 22.4 s. `blend`'s expressions run about 100 times
slower than its modes, so the vignette and the grain use only modes.

## 8. Reference match

`color_match` and the Colour tab's Match turn a reference, a film clip or a
still, into a grade that gives a clip its look (#561).
[COLOUR_MATCH.md](./COLOUR_MATCH.md) says how, where it falls short and what the
bench measures. One still can't vote against its own content, so a sand dune
reads as a warm grade; a film clip with several shots can.

## 9. Scopes and match metrics

`scopes` and the match measure in Oklab, with the same numbers every run
(`packages/grade/src/metrics.ts`). [MCP.md](./MCP.md#tools) has what `scopes`
takes and prints.

**Skin** is an ellipse in BT.601 Cb and Cr (`isSkinRgb`, #576). It finds 10 of
12 skin tones (a light flushed one and a sunburnt one fall just outside) and
leaves out 9 of 10 warm surfaces that aren't skin (a dark brown sign gets in).

**Colour bars mislead the palette distance.** Six colours sum up footage well,
but k-means splits eight bars differently in each picture. With the `clean` look
on them the palettes read 7.9 ΔE2000 apart, where pixel by pixel it's 2.2.

## 10. The LUT library and interchange files

`color_lut` (`apps/daemon/src/colour/files.ts`) is the way in and out. The
maths on text is `packages/grade/src/interchange.ts`. The library is
`<home>/luts/<name>.cube`, a name being lower case, digits and dashes; a
grade's `lut` names one and never holds a path. DRX isn't supported: it has no public spec. A match saves its LUT there as `match-<hash>`.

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

What an agent does with the tools, a person does in the workspace's Colour tab,
and both write the same flat `grade`.
The tab is `apps/web/src/components/dock/colour-tab.tsx`, and its controls are in
`apps/web/src/components/colour/`.
Clips the agent's last turn graded are marked with a plus, and once it's done a line
over the controls goes from one to the next and, held, shows a clip as it was
before the agent. A clip saved over by hand loses its mark.

Paused, the tab shows the engine's still. While the video plays, the clip's own
file plays, muted, through the grade's LUT in a WebGL2 shader over the player,
framed as the render is (#620, #633). What that live view can't do:

- It has only the LUT. Finishing and texts show in the still, and so does a
  grade's mask, mapped back through the clip's framing at that moment. The live
  view has no mask, and a subject mask is in neither (the tab says so, #917).
- After a cut the file seeks. Until its frame is within 0.3 s, the player's own
  picture shows, not marked Live (#916).
- It doesn't show over a stale render, under an insert that fills the frame, or
  without WebGL2 or a file the browser can play.
- Browsers follow different colour tags (#639): Safari and Chrome with a GPU a
  file's full-range and BT.601 tags, software Chrome (pinned, desktop) only an
  MP4's `colr` box. The page learns which from two tiny clips and corrects for it.
  BT.2020 isn't calibrated, and a file decoded another way (HEVC, ProRes, a tiny
  one) may be off.

How far apart they are, in 255, on the integration fixtures:

| Compared | Off by |
|---|---|
| The tab's still and a full render, a plain grade | 1.83 |
| The same, a matched grade | 1.72 |
| Live view and still, S-Log3, paused (test's limit 4) | 2.20 |
| Live view and still, two files with full-range or BT.601 tags | 4.96, 1.93 |
| Live view of a log file with a `colr` box and of one without | 0.28 |
| Live view and the render, playing, a 9:16 draft with a moving focus | 3.9 to 7.4 |
| The same, a split screen | 7.48 |
| Still and the render, the 9:16 draft and the split | 6.40, 7.80 |
