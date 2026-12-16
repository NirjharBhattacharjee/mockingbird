---
name: color-grade
description: Grade a video's colour by measuring it, as a colourist does, log footage included. Balance each shot (set the camera's log input, exposure, white balance, tone, skin), match the shots so cuts don't jump, match a reference film frame or still with `color_match`, then add a look from the LUT library or five free LUTs (clean, punchy, warm-film, teal-orange, faded) and finish with grain and glow. Use on every edit before the final render, when the user asks for a look or a grade or gives a reference, or when the reviewer fails a video on colour.
---

# Colour grade

You can't judge colour from a few stills, so grade by numbers. A colourist
works in four passes, and so do you: **balance** each shot, **match** the
shots to each other, give the whole a **look**, then **finish** it. `scopes`
reads the picture, one `grade` effect per clip changes it, `scopes` with that
`grade` says whether it worked before you save it, and `frames` is last, to
catch what the numbers miss.

`grade` is every setting in one effect, baked into one LUT (docs/COLOUR.md):

| Group | Settings | A colourist's name |
|---|---|---|
| Input | `input` | camera log to Rec.709 |
| Light | `exposure`, `temperature`, `tint` | primary correction |
| Tone | `contrast`, `pivot`, `highlights`, `shadows`, `whites`, `blacks`, `curve`, `curveR/G/B` | Lumetri's basic tab and curves |
| Wheels | `lift`, `gamma`, `gain`, `offset` (each `R`, `G`, `B`, `M`), `shadowA/B`, `midA/B`, `highA/B`, `zoneBalance` | colour wheels, split toning |
| CDL | `cdlSlopeR/G/B`, `cdlOffsetR/G/B`, `cdlPowerR/G/B`, `cdlSat` | the ASC CDL |
| Secondaries | `hueHue`, `hueSat`, `hueLuma`, `lumaSat`, `satSat` | Resolve's hue and saturation curves |
| Colour | `vibrance`, `saturation` | |
| LUTs | `lut`, `lutMix` (a library LUT), `look`, `lookMix` (a free look) | |
| Finishing | `grain`, `halation`, `bloom`, `vignette`, `diffusion`, `sharpen`, with their shape settings | film finishing |

`effects` lists every setting with its range and default. The person can
change the same grade by hand in the workspace's colour tab, so read the
clip's effects before you change it, and keep what they set unless asked.
`color` and `lut` effects still work on old projects; don't add them to a
new one.

`edit`'s `set` replaces a clip's whole `effects`, so send its other effects
along with the grade:

```json
{ "op": "set", "id": "c1", "effects": [
  { "name": "denoise", "amount": 0.5 },
  { "name": "grade", "input": "slog3", "exposure": 0.3, "saturation": 1.1, "look": "clean", "lookMix": 0.6 }
] }
```

## 0. Log footage

Flat, grey footage from a camera's log profile needs its `input` first, or
every other number is read off the wrong picture. Ask the user which camera
and profile if the file doesn't say (nothing guesses it): `slog3` (Sony
S-Log3, S-Gamut3.Cine), `vlog` (Panasonic), `clog3` (Canon Log 3), `logc3`
(ARRI LogC3, EI 800), `applelog` (iPhone Apple Log). Anything else is
`rec709`. `scopes` ends with a `footage` line read from the picture's
shape: `log` (ask which camera, since the shape doesn't say, and set
`input`), `Rec.709` (leave `input`), or can't tell: a very flat Rec.709
grade and dark log measure the same, so ask the user and don't guess.
Measure with `scopes` and `grade: {input}` before anything else; the
`footage` line then reads Rec.709.

An HDR source from a phone is brought to SDR before anything else
(MCP.md, HDR sources), so grade the picture `scopes` reports. Don't
correct the HDR conversion yourself.

## 1. Measure each shot

`scopes` with `from` and `to` on each clip's stretch of its source, and
`every: 0.2` for a clip under 3 s (the default reads one frame a second).
One number over a whole edit hides a dark shot between two bright ones. If the
edit crops (`vertical`, `zoom`), render it once ungraded and measure each
clip's span in that instead: a face that fills a 9:16 frame reads darker
than the wide shot it came from (0.36 against 0.48 on the #252 vlog).
Add `detail: true` to see each channel's 1st and 99th percentile (a cast in
the blacks or the whites), each zone's colour and the colour by hue.
Write down, per clip:

| Number | In range |
|---|---|
| mean luma | 0.40 to 0.60 for a face; a night scene or a moody piece can sit lower on purpose |
| 95th percentile | above 0.75, or the picture looks dull |
| 5th to 95th spread | 0.6 or more; under that it looks flat |
| crushed blacks, clipped whites | each under 1% |
| saturation | 0.15 to 0.35; under 0.08 looks washed out |
| skin | within 5° of the skin-tone line |
| blacks and whites' tint (`detail`) | the three channels' 1st percentiles close together, and the 99th too, unless the look wants a tint |

`skin` counts the pixels on the skin locus, a narrow band that leaves out
wood, sand, khaki and amber, but not every dark brown (a brown sign can
read as skin). With no face in the `frames`, ignore it for that shot. With
a face and dark brown behind it, treat the number as a rough guide, and
judge the face in `frames`.

Low saturation can be the brief: black and white, night, or the `faded`
look. Then keep it, skip the saturation range here and in step 2, and
grade the rest as usual.

Slides, screen recordings and white product shots are mostly white on
purpose: clipped whites and low saturation there are the page, not a
fault, and there's often no skin to read. Grade the webcam or the face in them, if there is
one, and leave the screen's colours alone.

## 2. Balance

Start with `color_match` without a `reference` (`{clip, base}`, `base` the
clip's grade now). It fits white balance, the black point, exposure, skin's
hue and saturation by grading the clip and measuring again, and answers
with the clip's new `grade` as `effect`, its `footage` verdict and the
errors before and after; it adds to what `base` sets, and `strength` below 1
takes some back. Read `held_back`: on log or can't-tell footage it
leaves exposure, black point and saturation alone, so settle `input` first
(section 0). Then check it the way you'd check your own grade, with
`scopes` and a still: it reads colour bars, graphics and a vivid look as
oversaturated and lowers `saturation` (put it back), a strong cast can
leave a `tint` the picture doesn't need, and strongly flushed skin can read
as warm light and cool the frame. Fix what's off by hand with the steps
below.

One `grade` per clip, set from its numbers, in the order a colourist works:
light, then tone, then colour. Change one thing and measure again with
`scopes` and the new `grade`; render a few seconds when it's close. The
exposure, white balance and contrast steps were measured on the #252 vlog;
the rest are where to start, so measure each. None is a formula:

- **Exposure.** Mean luma low: `exposure` up in steps of 0.3 stops (in
  linear light, so +1 doubles it). Stop when clipped whites pass 1%. On a
  talking head darkened 1.5 stops, +1.7 brought the mean from 0.16 back to
  0.51 with nothing clipped.
- **White balance.** Skin more than 5° toward yellow: lower `temperature`
  below 0, which cools the picture. More than 5° toward red: raise it, which
  warms it. A green or magenta cast is `tint`. A cast only in the blacks or
  only in the whites (`detail`'s tint) is not white balance: take it out
  with `shadowA/B` or `highA/B`, a few hundredths against the cast. (With
  the old `color`, its kelvin `temperature` runs the other way: raising it
  cools; on the #252 vlog about 1° of skin per 600 K.)
- **Contrast.** Spread under 0.6: `contrast` 1.1 to 1.2. Crushed blacks
  over 1%: `gammaM` 1.1 to 1.2 or `liftM` 0.02 to 0.05 lifts them, or lower
  `contrast`.
- **Tone.** The four sliders move one end of the picture and leave the
  hue alone. `shadows` +100 lifts a level-0.2 pixel by about 0.05 to 0.12 and
  a level-0.8 one by under a quarter of that; `highlights` is its mirror, so
  −40 recovers a bright sky without touching the faces. `blacks` and
  `whites` move the picture's black and white points by up to 0.1 with a soft
  knee. Use them for a window that's blown or a face in shadow, before a
  curve.
- **Saturation.** Under 0.15: `vibrance` 20 to 40 first (it favours dull
  colours and spares skin), then `saturation` 1.1 to 1.4 if it's still low
  (1.8 took 0.08 to 0.19 on the vlog below). Raise exposure first, since a
  dark picture reads as less saturated.

For a handoff from another colourist, `color_lut` `import` reads their
`.cdl`, `.cc`, `.ccc` or an EDL's CDL lines as `cdlSlope*`, `cdlOffset*`,
`cdlPower*` and `cdlSat`, one set for each correction by its id; put the
one for the shot into its `grade`.

## 3. Match the shots

Measure each balanced clip again. Next to each other, two shots of the
same scene (the same place and light, the same camera or a second angle on
it) should be within about 0.05 in mean luma, 0.03 in saturation and 3° in
skin. A cut to a different picture on purpose (a screen, slides, b-roll, a
card) keeps its own look. Past that, the cut jumps. Move the odd one toward
the others, not the others toward it. Two cameras or two lighting setups
usually need their own `temperature`.

When setting by hand doesn't close the gap, let `color_match` do it: the
hero shot is the `reference`, the odd shot is the `clip`, `contentTolerance`
0.8 (the shots show different things in the same light) and `strength`
0.7 to 1. Check with `scopes` and `reference` on the hero shot.

## 4. Match a reference

The user gives a frame, a still or a video that has the look they want
("make it look like this film"). Only measure it; never copy its footage.

1. **Pick the reference frames.** A still is one frame. For a video, `scenes`
   finds its shots and `frames` shows them: choose the stretch that has the
   look and leave out titles, credits and black. Give that stretch as the
   reference's `from` and `to`. `color_match` reads up to 60 frames across
   its shots, so a trailer's cuts all count.
2. **Read both.** `scopes` on the clip and on the reference with `detail:
   true`, or once on the clip with `reference` set, which says in words how
   far each zone is. The numbers to move are the ones that are out.
3. **Match.** `color_match {reference, clip, base}` with `base` the clip's
   grade now (its `input` and exposure are kept; log footage needs its
   `input` set first). The reply's `effect` is the whole new `grade`.
   Nothing is saved yet.
4. **Read the reply.**
   - `before` and `after`: the first line is the distance in JNDs (a
     just-noticeable difference, 0.02 in Oklab). Under 1 it isn't noticeable.
   - `residual`: ΔE2000 between the settings alone and the full match.
     Under 1, the settings are the match and the LUT adds little. Over
     about 3, much of the look is in the LUT: fine, but the person can't tune
     that part by hand.
   - `confidence`: each estimate from 0 to 1, low where the reference's shots
     disagree (a trailer cutting between a blue night and an orange
     interior). Look at the low ones in `frames`, and use `strength` below 1
     rather than trust them.
   - `checks`: `folds` over 0 or `monotone: false` means the LUT bends the
     picture; raise `smoothness` and match again.
   - `notes`: what the match left out and why. "Tone not matched" means one
     picture reads as log and the other as Rec.709: set the clip's `input`
     (or use a Rec.709 reference) and match again. "The colour transfer is
     left out" means copying the reference's colours would have banded the
     clip's dark gradients or greyed its vivid colours (a blue suit matched
     to a film with no blue), so only the global numbers moved. A lower
     `after` distance never makes up for that: look at a frame of the
     result beside the reference before you save it.
5. **Adjust.** `contentTolerance` up when the reference shows other things
   than the clip (a green field in the reference makes the clip's grass too
   green at 0, and ignores it at 1); `skinLock` (degrees skin's hue may move,
   default 4) down for a face you can't let drift; `strength` 0.6 to 0.8 when
   it's too much; `mode: exact` for one LUT and no settings.
6. **Save and re-measure.** Send the `effect` with `edit`'s `set`, then
   `scopes` with `grade` set to it and `reference` set. Done when the
   distance is under 1 JND (`scopes` aims under 2 with content balanced),
   skin is within 5° of the line and nothing clips; then `frames` to look.
   On a Tears of Steel shot (ungraded) matched to another shot of it through
   `warm-film`, the distance went from 3.0 to 0.7 JND in a 7.5 s match, with
   the skin still 9° off the reference's: check skin by eye and `skinLock`. Match one shot, then match the others to
   it as in step 3.

A film look is mostly where it puts the blacks and whites, the tint of its
shadows and highlights, and the saturation of a few hues. Those are
settings (`blacks`, the zone wheels, `hueSat`), so the person can keep them,
and what settings can't say stays in the LUT, which the library keeps as
`match-<hash>`. `color_lut` `export` writes the grade as a `.cube` or a
CDL, and `hald` makes an image to grade in an app like Photoshop and
`import` back.

## 5. Add a look

One look for the whole video: the same `look` in every clip's `grade`, with
`lookMix` below 1 to take some of it back. A LUT of your own in the library
(`color_lut` `list`, `import`) is `lut` and `lutMix` the same way, and goes
before the look. Both are applied last, after the correction. The free
looks are this playbook's `luts/` files:

```json
{ "name": "grade", "exposure": 0.3, "saturation": 1.2, "look": "warm-film", "lookMix": 0.8 }
```

Measured on a 6 s clip from the #252 vlog (iPhone HLG, a face in daylight;
before: luma 0.48, spread 0.10 to 0.93, saturation 0.14, skin 2.5°
toward yellow):

| Look | What it does | Luma, spread | Saturation | Skin | Suits |
|---|---|---|---|---|---|
| `clean` | a touch of contrast and colour | 0.47, 0.08 to 0.93 | 0.15 | 2.6° | talking head, interview, tutorial webcam |
| `punchy` | strong contrast and colour, no hue shift | 0.47, 0.06 to 0.94 | 0.18 | 2.5° | vlog, a short that has to pop |
| `warm-film` | softer contrast, lifted blacks, warm brights | 0.47, 0.11 to 0.91 | 0.14 | 4.1° | vlog, travel, lifestyle |
| `teal-orange` | teal shadows, orange brights | 0.47, 0.07 to 0.94 | 0.18 | 4.5° | cinematic, product film, trailer |
| `faded` | milky blacks, muted colour | 0.48, 0.16 to 0.86 | 0.10 | 2.5° | calm, nostalgic, a memory sequence |

The looks keep exposure and move skin by 2° at most, so correct first:
a look on a picture that's off makes it worse. `warm-film` and
`teal-orange` push skin toward yellow, so start them with skin at 1° or
less. `faded` takes saturation down by about a third, so it fails the
reviewer's 0.08 on a picture under 0.12; raise `saturation` in the
grade first. A `vignette` of 0.2 to 0.3 suits a face; leave it off screens and
slides.

Which look, by format (**brief** picks the format):

| Format | Look |
|---|---|
| Talking head, interview, podcast | `clean` |
| Screen tutorial, talk with slides | none on the screen; `clean` on the webcam if it's a separate clip |
| Vlog | `punchy` or `warm-film` |
| Product demo or launch | none or `clean` for the product's true colours; `teal-orange` for a cinematic launch film |
| News or commentary | `clean` |
| Anything the user calls calm, nostalgic or soft | `faded` |

If **style-match** measured a reference, its luma, spread and saturation
set the target instead of the table in step 1.

## 6. Finish

After the look, the picture gets the texture of film. These are spatial, so
they run after the LUT and `scopes` reads them little; set them last and
judge them in `frames`. Starting points, not measured:

- `grain` 0.1 to 0.3 (`grainSize` 1, `grainColor` 0.3) on a vlog or a film
  look; none on a screen recording.
- `halation` 0.2 to 0.4 and `bloom` 0.1 to 0.3 on a cinematic look, where
  bright lights glow; none on slides.
- `vignette` −0.2 to −0.3 on a face; none on screens. `diffusion` 0.1 to
  0.2 softens skin on a close-up. `sharpen` 0.3 to 0.6 on a webcam clip that
  looks soft.

Subtle is the rule: a viewer shouldn't be able to say what was done.

## 7. Render and check

The #252 vlog cut as a vertical short, three shots (a face to camera, a
sign, a bird in grass), `punchy`, in three rounds:

| Round | Settings | Clip 1 (face) | Clip 2 | Clip 3 |
|---|---|---|---|---|
| ungraded | none | luma 0.36, saturation 0.11 | 0.50, 0.17 | 0.45, 0.08 |
| 1 | clip 1 exposure +0.3, saturation 1.3; clip 3 saturation 1.8 | 0.42, 0.19, **6% clipped** | 0.49, 0.22 | 0.43, 0.19 |
| 2 | clip 1 gamma 1.15 for the exposure | 0.39, 0.18 | 0.49, 0.22 | 0.43, 0.19 |
| 3 | clip 1 gamma 1.25; clip 2 exposure -0.2 to match | 0.43, 0.18, skin 2.7° | 0.43, 0.20 | 0.43, 0.19 |


Render, then `scopes` on the render over each clip's span in the finished
video, and `frames` to look. Done when every clip is in step 1's ranges
(or the reference's, or the brief's low saturation) and matches the shots
of its scene as in step 3. If a number
is still out after three rounds, say which one and why (a scene shot
against the sun can't be fixed without clipping), and move on.

## Making the looks

`looks.ts` writes the `.cube` files: `bun plugin/skills/color-grade/looks.ts`.
They're ours and MIT. Change a look there, regenerate, and re-measure the
table above.
