---
name: color-grade
description: Grade a video's colour as a film's colourist does, each shot from its own picture. Covers the camera's faults (log input, exposure, white balance), `color_match`'s film grade fitted to the shot, one grade for one scene, matching a reference film frame or still, what finished films measure at, what only a full-size still shows, and finishing with grain and glow. Use on every edit before the final render, when the user asks for a grade, a look or a film feel or gives a reference, or when the reviewer reports a video's colour.
---

# Colour grade

A grade is worked out from the picture in front of you. A look laid over
every shot moves a correct shot and a wrong one by the same amount, so the
wrong one stays wrong. On 42 shots of a finished film, the five free looks
used that way passed 0 to 21% of the time on a check for a correct and good
grade; the film's colourist passed 90%, and `color_match`'s film grade 86%
(docs/COLOUR_FILM.md).

How the picture should feel is yours and the user's to decide: a neon night,
black and white or a bleached memory can all be right. This page gives you
the tools, what they do to a picture, and what finished films measure at.

A way through that works: look at a full-size frame of each scene and say
what the light is; fix the camera's fault, if there is one; fit a grade with
`color_match`, one for each scene, or build one by hand; check it with
`scopes` and full-size stills before you save it; finish with a little
grain or glow, if the piece wants it.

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
| LUTs | `lut`, `lutMix` (a library LUT), `look`, `lookMix` (a free look: section 5) | |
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
  { "name": "grade", "input": "slog3", "exposure": 0.3, "curve": "0/0 0.25/0.21 0.75/0.78 1/0.99", "saturation": 0.95 }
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

Write down, per clip. The film column is where 85 finished shots of Tears
of Steel sit (5th to 95th percentile), day and night:

| Number | Finished film | Read it as |
|---|---|---|
| mean luma | 0.26 to 0.47 | a talking head on YouTube sits higher, 0.40 to 0.60; a night scene lower, on purpose |
| 95th percentile | 0.56 to 0.91 | under 0.55 looks dull, unless it's night |
| 5th to 95th spread | 0.46 to 0.81 | under 0.45 looks flat |
| crushed blacks, clipped whites | | each under 1% |
| saturation | 0.07 to 0.22 | under 0.06 looks washed out, over 0.25 pushed, which can be the point |
| skin | 1° to 9° toward yellow | fine from 5° toward red to 9° toward yellow; pinker is the camera, not the person |
| blacks and whites' tint (`detail`) | | the three channels' 1st percentiles close together, and the 99th too, unless the scene's light has a colour |

These are where to look twice, not targets to push a picture to: most film
is darker and quieter than you expect.

`skin` counts the pixels on the skin locus, a narrow band that leaves out
wood, sand, khaki and amber, but not every dark brown (a brown sign can
read as skin). With no face in the `frames`, ignore it for that shot. With
a face and dark brown behind it, treat the number as a rough guide, and
judge the face in `frames`.

Low saturation can be the brief: black and white, night, a grey day. Then
keep it, and grade the rest as usual.

Slides, screen recordings and white product shots are mostly white on
purpose: clipped whites and low saturation there are the page, not a
fault, and there's often no skin to read. Grade the webcam or the face in them, if there is
one, and leave the screen's colours alone.

## 2. Grade the scene

**Say what the light is.** Look at a full-size still (`frames`) and name it:
daylight, shade, a lamp, dusk, a screen, or a mix. Only you can: to the
numbers, lamplight and a wrong white balance are the same picture, and so
are night and an underexposed day.

**Fix a fault in `base` first.** The film grade keeps the light it finds, so
hand it the right one:

- **Exposure.** A day scene that came out dark: `exposure` up in steps of
  0.3 stops (linear light, +1 doubles it) until the face or the subject
  reads, stopping when clipped whites pass 1%. Leave night alone.
- **White balance.** Something you know is white or grey (paper, a shirt, a
  road at noon) is orange or blue: `temperature` below 0 cools, above 0
  warms, in steps of 10. Leave a lamp's amber and dusk's blue.
- **Log.** `input` (section 0).

**Fit it.** `color_match` with no `reference`: `{clip, base, film}`, `clip` a
stretch of the scene that shows the people in it. It reads up to 30 frames and
fits a tone curve, white balance, split tone and saturation to this picture,
aimed at where finished films put blacks, skin, lamplight and leaves. The
answer's `effect` is the clip's whole new `grade`: it keeps `base`'s input,
exposure, `temperature`, `tint` and finishing, and replaces the rest. If the
person set any of the rest by hand (a curve, wheels, saturation, a LUT, a
look), ask before you replace it. The answer names the `film` it used; with no `film` in it,
the installed engine is older than this page and only balanced the clip.

`film` picks which films it aims at. It takes a few seconds a clip, so trying
all three and comparing the stills is cheap; two moods in one video show at
the cut:

| `film` | Measured on | Looks like | Could suit |
|---|---|---|---|
| `natural` (default) | Tears of Steel | real light, soft highlights, blacks just off zero | nearly everything: talking heads, vlogs, travel, interviews, product films |
| `moody` | Valkaama | low key, thin colour, a breath of green | night, drama, a quiet or tense story |
| `crisp` | Pioneer One | deep black, clean neutrals, a bright top | documentary, news, tech, winter |
| `off` | | a plain balance added to `base`: white balance, black point, exposure, saturation, skin's hue | a shot you'll grade by hand |

**Look at it.** `scopes` with the new `grade`, then a full-size still before
and after (`frames` on a few rendered seconds). Numbers don't see these:

- a face that's two colours, or a coloured edge along hair or a jaw;
- a sky in bands, or in two blues;
- a white shirt or a logo that isn't the colour it should be;
- colour you notice before you notice the person.

**Change it by hand** when something's off, one setting at a time:

- Too much: run it again with the same `base` and `strength` 0.6 to 0.8. It
  goes back toward the ungraded clip, not toward an older grade.
- A brand colour or a product has to be exact: no fit promises that. Film
  pulls a deep red toward tomato and a blue toward azure, `strength` 0.5
  about half as far, and `film: off` moves colours too. Compare a still with
  the original, and grade that shot by hand if it's out.
- A face still pink: `temperature` +5, or `tint` −5. Orange: the other way.
  A hue curve on skin (`hueHue`) cuts the face out of its picture and
  leaves an edge.
- Blown window or face in shade: `highlights` −40, `shadows` +30, which
  leave the hue alone.
- Dull: `saturation` up by 0.05, or `vibrance` 10 to 20, which spares skin.

For a handoff from another colourist, `color_lut` `import` reads their
`.cdl`, `.cc`, `.ccc` or an EDL's CDL lines as `cdlSlope*`, `cdlOffset*`,
`cdlPower*` and `cdlSat`, one set for each correction by its id; put the
one for the shot into its `grade`.

## 3. One scene, one grade

Shots of one scene from one camera in one light share a grade. Fit it on
the shot that shows the scene best, with its people, and put the same
`grade` on the others. On two scenes of the film (25 shots) one shared
grade scored about as well as a grade for each shot, and it can't add a
jump between cuts. Fit again only when the light or the camera changes; if
a shot is only brighter or darker than the rest, copy the grade and change
its `exposure`.

Then measure each one. Next to each other, two shots of the same scene
should be within about 0.05 in mean luma, 0.03 in saturation and 3° in
skin. A cut to a different picture on purpose (a screen, slides, b-roll, a
card) keeps its own look. Past that, the cut jumps: move the odd one toward
the others, not the others toward it.

A second camera that still doesn't sit with the first: render a few seconds
of the graded hero shot, and give that to `color_match` as the `reference`
with the odd shot as `clip`, `contentTolerance` 0.8 (the shots show
different things in the same light) and `strength` 0.7 to 1.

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
   skin is in section 1's range and nothing clips; then `frames` to look.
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

## 5. Looks and LUTs

The five free looks (`clean`, `punchy`, `warm-film`, `teal-orange`,
`faded`) know nothing about the picture. Alone, they leave a wrong shot
wrong. Over a scene that's already graded they're a tint, and `lookMix`
says how much: `warm-film` and `teal-orange` push skin toward yellow,
`faded` lifts the blacks to grey, `punchy` adds contrast and colour the
grade has already set. Compare the stills with and without. A LUT of the
user's own comes in with `color_lut` `import`, then `lut` and `lutMix`. It
runs before the look, and both run after the correction.

A screen recording, slides and a product's own page have the colours their
maker chose: a grade on them makes them wrong, so it goes on the camera's
footage. If **style-match** measured a reference, section 4 is the way to it.

## 6. Finish

After the grade, the picture gets the texture of film. These are spatial, so
they run after the LUT and `scopes` reads them little; set them last and
judge them in `frames`. Starting points, not measured:

- `grain` 0.1 to 0.3 (`grainSize` 1, `grainColor` 0.3) on a vlog or a film; none on a screen recording.
- `halation` 0.2 to 0.4 and `bloom` 0.1 to 0.3 on a cinematic look, where
  bright lights glow; none on slides.
- `vignette` −0.2 to −0.3 on a face; none on screens. `diffusion` 0.1 to
  0.2 softens skin on a close-up. `sharpen` 0.3 to 0.6 on a webcam clip that
  looks soft.

Subtle is the rule: a viewer shouldn't be able to say what was done.

## 7. Render and check

Render, then `scopes` on the render over each clip's span in the finished
video, and full-size `frames` of every scene. Done when:

- the stills hold up: skin looks like the person, whites are white in white
  light, nothing on section 2's list shows;
- each clip is in section 1's ranges, or out of them for a reason you can
  name (night, the brief, a reference);
- shots of one scene match, as in section 3.

If a number is still out after three rounds, say which one and why (a scene
shot against the sun can't be fixed without clipping), and move on. Show the
user a still before and after.

## Making the looks

`looks.ts` writes the `.cube` files: `bun plugin/skills/color-grade/looks.ts`.
They're ours and MIT.
