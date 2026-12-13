# Colour

A clip's colour is one effect, `grade`, in its `effects` in `project.json`.
The agent sets it with `edit` and the person with the workspace's colour tab,
so both edit the same grade, and every change is a version. `packages/grade`
bakes the whole grade into one 33-point `.cube`, and `render`, `scopes` and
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
| `saturation` | 0 to 3, 1 | About Rec.709 luma; 0 is black and white |
| `look`, `lookMix` | `""` or `clean`, `punchy`, `warm-film`, `teal-orange`, `faded`; 0 to 1, 1 | One of the color-grade playbook's LUTs, mixed in |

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
4. Lift, gain, gamma, offset, then contrast about the pivot.
5. Curves, then saturation, then everything is clipped to 0 to 1.
6. The look, sampled from its `.cube` and mixed by `lookMix`.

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
constants, and can come later.

## 4. The LUT and the filter

`gradeLut` writes the `.cube` to the temp folder as
`mockingbird-grade-<hash>.cube`, the hash of its text, so a change to the
maths makes a new file. A grade is baked once a process. It takes about
55 ms. The files are about 1 MB each and stay for the system to clear.

`gradeFilter` puts it on the picture with the YUV matrix spelled out
(Rec.2020 for `applelog`, Rec.709 for the rest), at 16 bits a channel with
trilinear interpolation, and back to BT.709 YUV, labelled so. An HDR source
is brought to SDR first ([MCP.md, HDR sources](./MCP.md#hdr-sources)), so grade it with
`input: rec709`.

## 5. Who uses it

- **`render`** asks the catalog for each clip's filter, as for every effect.
  A graded clip's graph has one `lut3d`.
- **`scopes`** takes `grade`, the effect's settings without its name, and
  measures the picture through it, so the agent can check a grade before it
  saves it.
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
  `frame`): made 16-bit RGB with the input's YUV matrix, scaled to 1.5 times
  `w` (or the source's width if that's less) and kept as a one-frame FFV1
  `.mkv` beside the stills. Each new grade of that moment then runs only the
  LUT and the scale on it, not the seek and the decode. The JPEGs are kept
  in `<home>/cache/stills/` by the frame and the filter, which names the
  LUT's hash. A bad grade is a 400.

## 6. How close the still is

`apps/daemon/test/grade.integration.test.ts` grades colour bars with the
contrast taken out (`input: slog3`, a few settings, `warm-film`) through
`render` and through the still, and fails if they differ by a mean of more
than 2 in 255. They differed by 1.43 grading the full frame, and 1.45 from
the kept frame at 1.5 times the still's width. At the still's own width it
was 2.23: the filter's 4:2:0 step halves the colour of a small picture, so
the kept frame stays larger than the still. Grading the frame before
scaling it matters: scaling first gave 1.9 on the identity grade, grading
first 0.57.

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
