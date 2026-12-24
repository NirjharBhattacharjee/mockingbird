# The film grade

`color_match` with no `reference` grades a clip as a film's colourist would:
it reads the picture and fits a tone curve, white balance, split tone and
saturation to it. Two clips get two different grades and land in the same
place. A look does the opposite: one fixed change laid over every shot,
right or wrong.

The maths is `packages/grade/src/film.ts` and `film-read.ts`; the answer is
ordinary `grade` settings a person can change in the colour tab, with no
LUT behind them. Fitting takes 0.1 to 0.2 s after the frames are read.

## 1. Where the aims come from

[Tears of Steel](https://mango.blender.org) is a live-action short whose
ungraded frames are public along with the finished film. 107 of its shots were
paired, the camera's linear light against what the colourist delivered: day,
night, lamplight, faces from dark to light. What the colourist did follows
simple lines:

| | Before `x`, after | Read as |
|---|---|---|
| 1st, 5th percentile of luma | `0.037 + 0.44x`, `0.02 + 0.57x` | grey blacks come down, never to zero |
| 25th, median | `0.96x − 0.026`, `1.16x − 0.044` | the lower mids hold, the median rises a little |
| 95th, 99th | `0.291 + 0.67x`, `0.31 + 0.67x` | a dull top opens up, a bright one doesn't move |
| skin | OkLCh hue 18° to 49° becomes 49° to 74°, chroma 0.03 to 0.09 | the camera's pink goes, on every tone of skin |
| the light | most of its yellow or blue stays | night stays dusk blue, a lamp stays amber |

The tone lines are fitted on every other shot. The other half is what the
bench scores. The rest (how far tints, skin and saturation go) was set by
measuring and by eye with shots from both halves in view, so the bench is a
fair test of tone and a kinder one of colour.

Two independent films gave the other moods their numbers: `moody` is
Valkaama (blacks at 0.015, mids at 0.8, chroma at 0.78, a little green),
`crisp` is Pioneer One (blacks at 0.004, chroma at 0.85, near-neutral tints).
The curve never runs flatter than 0.3, so a grey black of 0.10 stops at 0.03:
letting it go all the way crushed 39 of the bench's 42 shots.

## 2. How a clip is fitted

1. **Read.** Up to 30 frames through `base`'s input, exposure, temperature
   and tint. Skin and the near-neutral pixels are picked once, on that
   picture, and followed: picking again after a grade would lose a face that
   changed hue and let a cast hide among the pixels it made neutral.
2. **Aim** (`filmAims`). The lines above, held to what the film shows. Past
   that range the scene wins: a noon sky stays bright, a black backdrop
   stays black and doesn't wash out who's in front of it, a shot with nothing
   dark in it (only sky, a white wall) keeps its tones, and a face keeps its
   lightness, a dark one above all. A dim shot is lifted a little and its
   blacks not at all, which is what the colourist did with the film's nine
   dim ones. A black and white picture stays black and white.
3. **Fit** (`filmGrade`). Eight rounds of grading the frames with
   `gradePixel`, measuring, and moving each setting: `curve`, `gainR/G/B`
   (white balance), the shadow and highlight wheels, `saturation`.
   `temperature` and `tint` stay as `base` has them: the fix a person made,
   and what the next fit starts from. So grading a graded clip gives the
   same grade. `lumaSat` thins
   colour in the highlights and the blacks, and leaves get a broad `hueSat`
   dip.

No hue curve touches skin. An early version turned pink skin with `hueHue`,
scored well, and left an orange edge along a hairline: only a full-size
still showed it. The balance does that work now, for the whole picture at
once. For the same reason the curve is held to a slope of 1.3 in the
highlights: it runs on each channel, and a steeper one gave white clouds
pink and cyan edges that no check caught.

## 3. The bench

`bun run bench:grade` scores each method on the 42 shots the tone lines
never saw, with `evals/grade-checks.ts`. *Correct* is clipping, crushing,
exposure, skin, one colour across a face, the tint of blacks and whites, the
scene's light and the colour kept. *Good* is contrast, blacks, highlight
roll-off, colour density and skin standing apart. The bars were set by
measuring all the finished shots, so the first row isn't a surprise; the
others are the test. It exits with 1 when the colourist or the film grade
passes under 85% on either score, or a bad grade passes both on over 25%.

| Method | Correct | Good | Both | ΔE2000 to the colourist | Fails most on |
|---|---|---|---|---|---|
| colourist | 90% | 100% | 90% | 0.0 | skin (2), tint of blacks and whites (2) |
| film | 90% | 95% | 86% | 6.4 | tint of blacks and whites (2), colour kept (2) |
| film, moody | 88% | 86% | 76% | 7.8 | colour kept (4), skin stands apart (4) |
| film, crisp | 76% | 98% | 76% | 6.6 | colour kept (6), skin (4) |
| nothing done | 52% | 19% | 7% | 9.0 | contrast (24), blacks (18) |
| auto-balance | 31% | 26% | 10% | 10.1 | contrast (21), colour kept (12) |
| look clean | 55% | 33% | 19% | 9.0 | contrast (21), skin (12) |
| look punchy | 45% | 33% | 21% | 9.5 | tint of blacks and whites (16), contrast (12) |
| look warm-film | 48% | 5% | 2% | 9.3 | blacks (32), contrast (23) |
| look teal-orange | 48% | 38% | 19% | 9.2 | contrast (16), one face, one colour (12) |
| look faded | 21% | 0% | 0% | 10.7 | blacks (42), contrast (41) |
| oversaturated | 21% | 2% | 2% | 10.9 | colour density (32), tint of blacks and whites (24) |
| crushed | 0% | 0% | 0% | 12.2 | crushing (41), blacks (41) |
| green cast | 21% | 7% | 0% | 11.5 | tint of blacks and whites (28), contrast (22) |
| sepia | 5% | 12% | 0% | 9.8 | colour kept (40), contrast (24) |

A shot has to pass every check of a score to count. "Auto-balance" is what
`color_match` did here before, still there as `film: "off"`.

How much of a camera fault each takes out, the same shot graded with the
fault and without:

| Fault | film | auto-balance |
|---|---|---|
| one stop under | 11% | -15% |
| one stop over | 7% | -35% |
| too warm | 8% | -2% |
| too blue | -14% | -14% |
| green | 46% | 30% |
| magenta | 27% | 20% |

This is where the film grade is weakest, and why the playbook has the agent
set `exposure` and `temperature` in `base` first. To the numbers a wrong
white balance is lamplight or dusk, and an underexposed day is night. A
green or magenta cast is nobody's lighting, so half of it or a quarter goes.

One grade for a whole scene does as well as one a shot: on a room (9 shots)
and a canal (16) with faces, a grade fitted on all of a scene's shots passed
the same number of checks as separate ones.

## 4. What the checks can't see

- **Small smears.** A hue edge along hair, or a sky in two blues, passes.
  The playbook has the agent look at full-size stills for these.
- **Taste.** *Good* means inside what one film's colourist did. A deliberate
  silent-film or neon grade fails it.
- **A wide exposure bar.** The film's own shots move a lot, so it only fails a
  picture more than about 1.5 stops out.
- **Exact colours.** Film moves vivid colours. Tears of Steel's colourist
  turned blues 25° toward cyan and reds 21° toward orange (medians, OkLCh
  hue); the film grade moves each about 9°, so a crimson robe comes out a
  little tomato and a royal blue suit a little azure. A lower `strength`
  moves them less, and `film: "off"` moves colours too: for a product or a
  brand, compare a still with the original.
- **Shots mostly of neon effects** are left out: the ungraded frame has
  little in common with the finished one.

## 5. The film's numbers and `scopes`

`scopes` with `targets: true` used to aim for skin within 5° of the
skin-tone line and a mean saturation of 0.15 to 0.35. The finished film
meets the first on 21% of its shots and the second on 19%: skin sits 1° to 9°
toward yellow, and saturation at 0.07 to 0.22. An agent that chased the old
numbers oversaturated everything. The aims, the playbook and the reviewer
now use the film's.

## 6. Footage and licences

None of it is in the repo; the bench fetches about 330 MB once into
`MOCKINGBIRD_BENCH_COLOUR` or `~/.cache/mockingbird-bench/colour`.

| Footage | Used for | Licence |
|---|---|---|
| Tears of Steel, ungraded and finished frames ([media.xiph.org](https://media.xiph.org/tearsofsteel/)) | the aims, the bench | CC-BY 3.0, (CC) Blender Foundation, mango.blender.org |
| [Valkaama](http://www.valkaama.com/), Tim Baumann | `moody`'s numbers | CC BY-SA 3.0 |
| [Pioneer One](https://web.archive.org/web/20111230205446/http://www.pioneerone.tv/), episode 1 | `crisp`'s numbers | CC BY-NC-SA 3.0. Measured only: no frame of it is in the repo or fetched by the bench |

`bench/grade-shots.json` lists each shot's files, its frame in the finished
film and the faces in it, boxed by hand: finding skin by colour takes warm
wood and stone for a face.
