# Auto-balance

`color_match` with no `reference` and `film: "off"` balances a clip (#575);
without `film` it fits a film grade ([COLOUR_FILM.md](./COLOUR_FILM.md)),
which does better on real footage. The balance fits grade settings that
correct the clip's white balance, black point, exposure, skin and
saturation, with nothing to match against. The maths is
`packages/grade/src/balance.ts` and `balance-read.ts`, ported to TypeScript
from color-grade-ai's `solve_grade.py` and `grade_metrics.py` (MIT, see
[NOTICE.md](../NOTICE.md)). The answer is settings a person can change in
the colour tab, not a LUT.

## 1. What it measures

Each error is 0 on a balanced picture. The total is their weighted sum, and
the loop lowers it.

| Error | How | Weight |
|---|---|---|
| White balance | The light's colour: Shades of Gray (Minkowski p 6) blended 60/40 with White Patch (the brightest 1%), as red and blue gains against green; the error is the larger gain's distance from 1. Measured without skin (warm by reflectance), pixels purer than 0.45 (a red prop isn't a red light), or luma under 0.05 or over 0.98, unless that leaves under 256 pixels | 1 |
| Exposure | Median luma minus 0.45 | 0.8 |
| Black point | How far luma's 1st percentile is above 0.02 | 0.6 |
| Saturation | Hasler and Süsstrunk's colourfulness outside 25 to 95 (on 0-255), in band widths. Inside the band there's no target: a grey warehouse and a fruit market are both right | 0.4 |
| Skin | Skin's mean OkLCh hue from the skin-tone line (45°), over 30°, once skin is 1% of the picture, ramping to full weight at 6% | 0.5 |

Skin is `isSkinRgb`, the skin locus ([COLOUR.md §9](./COLOUR.md#9-scopes-and-match-metrics)).

## 2. The stages

In order, each on the picture the ones before it left:

| Stage | Settings | Fitted as | Tone |
|---|---|---|---|
| White balance | `temperature`, `tint`, and `gainR`, `gainB` for what's past ±100 | A display gain `g` is `g^2.4` in light; temperature 100 doubles red against blue, tint 100 halves green | no |
| Black point | `liftM` | `(0.02 − p1)/(1 − p1)`, which keeps white | yes |
| Exposure | `exposure` | `2.4 × log2(0.45 / median)` stops | yes |
| Skin | `hueHue` | A bump 30° either side of skin's hue moving it to the line, when it's more than 3° off | no |
| Saturation | `saturation` | To the nearest edge of the band, only from outside it | yes |

**The closed loop.** Each stage's fit is tried at 0.1 to 1.5 times its
size: the clip's pixels (16,384 of them, spread over 30 frames) go through
`gradePixel` with the candidate settings, are measured again, and the
strength that lowers the total most is kept, or none. The greedy search can
drop a step that would have helped a later one, so the chain at face value
(every stage at 1) is tried too, and whichever measures lower wins.

**Log.** The tone stages' targets describe a graded Rec.709 picture, so they
run only when the picture, read through the clip's `input`, is Rec.709 by
`footage` ([COLOUR.md §3](./COLOUR.md#3-the-log-inputs)). On log or
can't-tell footage they're held back and listed in `held_back`; white
balance and skin still run.

**The clip's grade.** The clip is read through `base`, its grade now (log
input, exposure, white balance and the rest), and each stage adds to what
`base` already sets, so the reply's `effect` is what the loop measured.
`settings` are the ones that changed from `base`, a reset to the default
included (a red gain `base` had and the clip doesn't need goes back to 1).
A `hueHue` curve in `base` is kept and the skin stage is held back. Apple
Log is decoded with the BT.2020 matrix, as the render decodes it.
`strength` (0 to 1) takes the settings back toward `base`, and a skin
bump toward a flat curve. `mode`, `smoothness`, `contentTolerance` and
`skinLock` only apply to a match, and balancing refuses them.

color-grade-ai sets the black point last. Here it comes before exposure:
milky blacks lose 76% of their error that way against 64%, and they land on
the clean scene (ΔE2000 0.0 against 7.4).

## 3. How well it works

`bun run bench:colour` prints this table ([COLOUR_BENCH.md](./COLOUR_BENCH.md)).
On the scenes in `packages/grade/test/scenes.ts` (ported from
color-grade-ai's `eval_scenes.py`: a neutral wall at the target median, a
grey step wedge, five skin tones and four saturated props, 240 by 180),
each with one defect. "Removed" is the share of the total error gone; the
clean scene itself measures 0.055 (mostly its skin, 2.6° off the line), so
that's the floor. ΔE2000 is the mean distance to the clean scene.

| Scene | Error before | After | Removed | ΔE2000 to the clean scene | Settings |
|---|---|---|---|---|---|
| warm tungsten | 0.397 | 0.011 | 97% | 11.7 → 5.7 | temperature −100, tint 58.3, gainR 0.977, gainB 1.023, hueHue |
| cool daylight | 0.228 | 0.015 | 94% | 11.2 → 4.3 | temperature 100, tint 41.9, gainR 1.006, gainB 0.994, exposure 0.233, hueHue |
| green LED | 0.172 | 0.071 | 59% | 12.6 → 8.8 | temperature −9, tint 41.9, exposure −0.159 |
| magenta stage | 0.606 | 0.056 | 91% | 14.0 → 3.1 | temperature −30.2, tint −100, gainR 0.915, gainB 0.915, exposure 0.501 |
| underexposed | 0.148 | 0.101 | 32% | 12.9 → 5.8 | exposure 1.597, saturation 0.988 |
| overexposed | 0.311 | 0.026 | 92% | 17.5 → 3.4 | temperature 0.1, tint 11.9, liftM −0.127, exposure −0.795 |
| milky blacks | 0.225 | 0.055 | 76% | 8.4 → 0.0 | liftM −0.191 |
| warm and dark | 0.578 | 0.148 | 74% | 13.9 → 9.6 | temperature −81.2, tint 42.6, exposure 0.668 |
| cool and milky | 0.232 | 0.035 | 85% | 10.1 → 3.0 | temperature 68.5, tint 19.9, liftM −0.136, exposure 0.155 |
| washed out | 0.194 | 0.014 | 93% | 5.7 → 5.7 | temperature −8.4, tint −0.9, hueHue, saturation 1.223 |
| oversaturated | 0.150 | 0.028 | 82% | 5.0 → 3.2 | saturation 0.809 |
| flushed skin | 0.225 | 0.036 | 84% | 1.7 → 3.4 | temperature −19.9, tint −15.9, hueHue |

80% removed on average, 32% at worst (color-grade-ai reports 81% and 60% on
its own scenes). A scene takes 0.15 to 0.6 s on this Mac (Apple Silicon). Where it falls
short, and why:

- **Clipped whites bias the light.** Under a strong cast the brightest
  patch clips in one channel, so the estimate is off and the fit adds tint
  (58 on tungsten): the error is gone but the picture is only half way back.
- **Skin leaving the locus reads as a cast.** Brightening the underexposed
  scene pushes its lightest skin out of the skin locus (18.5% of the
  picture is skin before, 5.6% after), and that skin then reads as warm
  light. Strongly flushed skin falls outside the locus too, so the balance
  cools the whole frame for it.
- **The band isn't every picture's.** Colour bars, graphics and a vivid
  look read as oversaturated: the fixture's bars get `saturation` 0.47.
- **The skin bump turns its neighbours.** Reds within 30° of skin's hue
  turn with it.

The agent measures the result with `scopes` and looks at a still before
saving it.
