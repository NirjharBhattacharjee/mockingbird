---
name: color-grade
description: A video's colour, worked on as a film's colourist does. One call, `color_grade`, grades a whole project scene by scene and shows it before and after; this page is how to judge those pictures, what only somebody looking can tell the tool (a lamp or a camera set wrong, a face in shade or dark skin), grading by hand, one look across cuts, matching a reference frame, and finishing with grain and glow. Helps with any footage's colour, when the user asks for a grade, a look or a film feel or gives a reference, or when the reviewer reports a video's colour.
---

# Colour grade

`color_grade {project}` grades every clip in one call and saves it as one
edit. It reads each shot's light, tones and faces, and fits a white balance,
a tone curve, film's dyes and its colour to that picture. Two shots get two
grades and land in the same place. Then it shows you.

You are its eyes. It measures better than you do, but it can't tell a lamp
from a camera set wrong, night from a day shot too dark, or shade from dark
skin: to the numbers those are the same picture. Looking at the sheets and
saying which is the part of the job nobody else can do.

How the picture should feel is yours and the user's to decide. A neon night,
black and white or a bleached memory can all be right. This page gives you
the tools, what they do to a picture, and what finished films measure at.

## 1. Grade the project

1. **Log footage first.** Flat, grey footage from a camera's log profile
   needs its `input` on the clip before anything else (section 5).
2. **`color_grade {project}`.** Cuts from one take in one light share a curve
   and a balance, so a jump cut doesn't show; each shot's faces and vignette
   are its own. A clip's `input`, exposure, temperature, tint and finishing
   are kept. `left_alone` lists what it didn't touch, and why: screens,
   slides, drawings, motion pages, inserts keyed or blended over the cut, and
   any clip whose grade somebody made or changed by hand. Look for dashboards
   and colourful title pages: with many colours in them they aren't recognised
   as drawings, and get graded. Put their colours back with `edit`'s `set`.
3. **Open every file in `sheets`.** Each numbered pair is a clip before and
   after, with its framing and its colour effects as the render draws them.
   Blur, captions and other effects aren't drawn. `scenes[].pairs` says which
   clips a number stands for.
4. **Read `doubts`.** Each is a question only you can answer, with the
   setting that answers it.
5. **Grade again only the clips that need it**, with `clips` and what you
   saw (section 2). The rest stay as they are.

Seven clips take about five seconds, so grading again is cheap. A file in no
project: `{clip: {path, from, to}}` returns its `effect` and saves nothing.

## 2. Say what you see

| You see | Send, with `clips` | What it does |
|---|---|---|
| A white shirt, paper or a grey road that's orange, blue or green | `white: {x, y}`, a point on it in the sheet's picture, 0 to 1 | reads the light off that spot and takes all of it out: the surest of these |
| The whole picture is off and nothing in it is white | `light: "white"` | takes out most of the cast. Not with a blue sky in the picture: it takes much of the blue |
| A lamp, a sunset, a neon sign, dusk, a forest: the light has that colour | `light: "keep"` | leaves the light as the camera saw it |
| People in shade in front of something bright | `relight: 1` to `1.5` | a soft window of light on them that follows their faces, the sky behind left alone. Not for dark skin in good light: that's right as it is. None on a clip with camera moves, `reverse` or `freeze`: it would drift off, and the reply says so |
| Right, but too much | `strength: 0.6` to `0.8` | goes back toward the camera's picture |
| Night that came out as day | `strength: 0.5`, or `film: "moody"` | keeps it dark |
| Day, and still too dark | put `exposure` 0.5 to 1.5 in the clip's `grade` first (section 4), then grade it again | builds on it; left alone it lifts a dark picture by a third or less, since it could be night |

A clip remembers what you said of its light, its `film` and its `strength`,
and every later `color_grade` holds to it, even after a change by hand. Say
something else to change it: `light: "auto"` forgets a `white` or a `keep`.

Left on `auto`, `color_grade` takes out only part of what looks like a cast,
because most cameras are nearly right and most coloured light is there on
purpose. That's safe and often not enough: with a cast planted in 40 clips,
`auto` took out 6 to 21% of it, and one word from somebody who could see it,
`light: "white"`, 61 to 95%.

`film` picks which finished films it aims at. `film: "all"` draws the four
side by side for each scene and saves nothing, which is what to show the
user when the look isn't settled:

| `film` | Looks like | Could suit |
|---|---|---|
| `natural` (default) | the light put right, soft highlights, deep but open shadows, whites left white | nearly everything: talking heads, vlogs, travel, interviews, product films |
| `warm` | golden skin and highlights, a little teal in the shade | food, family, weddings, a summer evening |
| `moody` | low key, thin and slightly cold colour | drama, a tense or quiet story, night |
| `crisp` | bright, clean and neutral, deep black | news, tech, documentary, winter |
| `off` | only the camera's faults: white balance, and a dark exposure lifted | a shot you'll grade by hand |

Two films in one video show at the cut. Keep to one unless the change is the
point.

## 3. Judge the sheets

Open each at full size. Look at the people first, then the sky, then the
whites, then the blacks. In blind rankings of 800 sheets of grades, these are
what sent a picture back:

- **Skin** that's pink, orange, green or grey, or a face you can't read. A
  face can be dark because the person is: judge whether it looks alive, not
  whether it's light.
- **Whites with a colour in them** when the light has none, or whites that
  went grey.
- **A sky** that went grey, cyan or navy, or shows bands.
- **Shadows** you can't see into, or that turned blue or milky.
- **Colour** you notice before you notice the person: neon grass, orange
  flowers, a jacket that's one flat red.

What won: clean whites, shadows deep but open, one clear step more contrast
than a flat camera picture and hardly any on one that has it, faces a little
lighter than they came in, skies and leaves 10 to 40% more colourful than
the camera's and no more.

A picture that was good already should hardly change. When the before is
better, say so and use a lower `strength`: on vivid footage, sky and sea at
noon, judges put the untouched picture first about four times in ten.

What a sheet is too small to show, look for in full-size `frames` of a few
rendered seconds: an edge of the wrong colour along hair or a jaw, a face in
two colours, noise in shadows that were lifted.

A colour that has to be exact (a brand, a product, paint) is outside what
any fitted grade promises. Compare a still with the original, and grade that
shot with `film: "off"` or by hand.

## 4. By hand

`grade` is every setting in one effect, baked into one LUT (docs/COLOUR.md),
and what `color_grade` writes is an ordinary `grade`. Change it with `edit`'s
`set`, which replaces a clip's whole `effects`, so send its others along:

```json
{ "op": "set", "id": "c1", "effects": [
  { "name": "denoise", "amount": 0.5 },
  { "name": "grade", "input": "slog3", "exposure": 0.3, "curve": "0/0 0.25/0.21 0.75/0.78 1/0.99", "saturation": 0.95 }
] }
```

| Group | Settings | A colourist's name |
|---|---|---|
| Input | `input` | camera log to Rec.709 |
| Light | `exposure`, `temperature`, `tint` | primary correction |
| Tone | `contrast`, `pivot`, `highlights`, `shadows`, `whites`, `blacks`, `curve`, `curveR/G/B` | Lumetri's basic tab and curves |
| Wheels | `lift`, `gamma`, `gain`, `offset` (each `R`, `G`, `B`, `M`), `shadowA/B`, `midA/B`, `highA/B`, `zoneBalance` | colour wheels, split toning |
| CDL | `cdlSlopeR/G/B`, `cdlOffsetR/G/B`, `cdlPowerR/G/B`, `cdlSat` | the ASC CDL |
| Film | `density` | subtractive colour: vivid colours go deeper, not louder, and the curve keeps hues |
| Secondaries | `hueHue`, `hueSat`, `hueLuma`, `lumaSat`, `satSat`, `warp` | Resolve's hue and saturation curves, and its colour warper |
| Colour | `vibrance`, `saturation` | |
| LUTs | `lut`, `lutMix` (a library LUT), `look`, `lookMix` (a free look: section 8) | |
| Finishing | `grain`, `halation`, `bloom`, `vignette` (`vignetteX/Y` its middle), `diffusion`, `sharpen`, with their shape settings | film finishing |

`effects` lists every setting with its range and default. The person can
change the same grade in the workspace's colour tab, so read the clip's
effects before you change it, and keep what they set unless asked. `color`
and `lut` effects still work on old projects; don't add them to a new one.

- **A window.** A picture effect takes a `mask`: a second `grade` through an
  `ellipse`, a `rect`, a `polygon` or the `subject` changes one part of the
  picture. `feather` softens its edge, an ellipse or a rect may hang over the
  frame's, and `path` moves it (`track` gives one). `relight` makes one for
  faces.
- **One colour.** `warp: "c83c2e>b8402f"` moves the colours near the first to
  the second and leaves the rest. A hue curve (`hueHue`) on skin cuts the
  face out of its picture and leaves an edge; a warp doesn't.
- **Exposure** is in stops of linear light, +1 doubles it. **`temperature`**
  above 0 warms.
- **Another colourist's CDL.** `color_lut` `import` reads `.cdl`, `.cc`,
  `.ccc` or an EDL's CDL lines as `cdl*` settings, one set for each
  correction by its id; put the one for the shot in its `grade`.

`color_grade` on a clip keeps its input, exposure, temperature, tint and
finishing and fits the rest again. So a face warmed by hand after a
`color_grade` loses that if you name the clip in a second one: change
exposure and temperature, which it builds on, or stop grading that clip.

## 5. Log and HDR footage

Nothing guesses which camera made a log clip. Ask the user which camera and
profile if the file doesn't say, and set `input`: `slog3` (Sony S-Log3,
S-Gamut3.Cine), `vlog` (Panasonic), `clog3` (Canon Log 3), `logc3` (ARRI
LogC3, EI 800), `applelog` (iPhone Apple Log). Anything else is `rec709`.

`doubts` says when a clip reads as log with no `input`, and `scopes` ends
with a `footage` line: `log`, `Rec.709`, or can't tell, because a very flat
Rec.709 picture and dark log measure the same. Ask, don't guess.

An HDR source from a phone is brought to SDR before anything else (MCP.md,
HDR sources), so grade the picture you're shown.

## 6. Across the cuts

A cut shouldn't jump. `color_grade` holds shots of one take together and
brings different takes to the same aims, which leaves neighbours nearer each
other than the camera had them. Then look along the sheet in order: a shot
that stands out is moved toward the others, not the others toward it.

- One is warmer or bluer: `light` or `white` on that clip.
- One is only brighter or darker: its `exposure`, then `color_grade` it again.
- A second camera that still doesn't sit: section 7, with a rendered moment
  of the good shot as the `reference` and `contentTolerance` 0.8.

A cut to a different picture on purpose (a screen, slides, b-roll, a card)
keeps its own look.

## 7. Match a reference

The user gives a frame, a still or a video that has the look they want
("make it look like this film"). Only measure it; never copy its footage.

1. **Pick the reference frames.** A still is one frame. For a video, `scenes`
   finds its shots and `frames` shows them: choose the stretch that has the
   look and leave out titles, credits and black. Give that stretch as the
   reference's `from` and `to`. `color_match` reads up to 60 frames across
   its shots, so a trailer's cuts all count.
2. **Match.** `color_match {reference, clip, base}` with `base` the clip's
   grade now (its `input` and exposure are kept; log footage needs its
   `input` set first). The reply's `effect` is the whole new `grade`.
   Nothing is saved yet.
3. **Read the reply.**
   - `before` and `after`: the first line is the distance in JNDs (a
     just-noticeable difference, 0.02 in Oklab). Use it to compare two tries
     on the same clip, not as a mark to reach. A graded copy of the same shot
     can land under 1, but good matches between different scenes have measured
     6.7 and 10.6.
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
     to a film with no blue), so only the global numbers moved.
4. **Look.** A lower distance never makes up for a picture that looks wrong:
   `scopes` with the new `grade` and the `reference`, then a frame of the
   result beside the reference, before you save it. The match is done when the
   zones and the skin have moved the right way, nothing clips or bands, and
   that frame looks right beside the reference.
5. **Adjust.** `contentTolerance` up when the reference shows other things
   than the clip (a green field in the reference makes the clip's grass too
   green at 0, and ignores it at 1); `skinLock` (degrees skin's hue may move,
   default 4) down for a face you can't let drift; `strength` 0.6 to 0.8 when
   it's too much; `mode: exact` for one LUT and no settings.
6. **Save** with `edit`'s `set`, then match the other shots to this one as
   in section 6. `color_grade` then leaves them alone, unless you name them.

What settings can't say of a match stays in a LUT the library keeps as
`match-<hash>`. `color_lut` `export` writes a grade as a `.cube` or a CDL,
and `hald` makes an image to grade in an app like Photoshop and `import`
back.

## 8. Looks and LUTs

The five free looks (`clean`, `punchy`, `warm-film`, `teal-orange`, `faded`)
know nothing about the picture: laid on alone, they move a right shot and a
wrong one by the same amount. Over a scene that's already graded they're a
tint, and `lookMix` says how much. `warm-film` and `teal-orange` push skin
toward yellow, `faded` lifts the blacks to grey, `punchy` adds contrast and
colour the grade has already set. A LUT of the user's own comes in with
`color_lut` `import`, then `lut` and `lutMix`. It runs before the look, and
both run after the correction.

A screen recording, slides and a product's own page have the colours their
maker chose: a grade on them makes them wrong.

## 9. Finish

The texture of film goes on last, after the colour, and `scopes` reads it
little. `color_grade` sets only a soft vignette round the people, and none
over a blown sky or a white backdrop, which it would turn grey. The rest is
yours. Starting points, not measured:

- `grain` 0.1 to 0.3 (`grainSize` 1, `grainColor` 0.3) on a vlog or a film;
  none on a screen recording.
- `halation` 0.2 to 0.4 and `bloom` 0.1 to 0.3 on a cinematic look, where
  bright lights glow; none on slides.
- `diffusion` 0.1 to 0.2 softens skin on a close-up. `sharpen` 0.3 to 0.6 on
  a webcam clip that looks soft.

Subtle is the rule: a viewer shouldn't be able to say what was done.

## 10. Render and check

Render, then full-size `frames` of every scene, and `scopes` on the render
over each clip's span. Finished shots of Tears of Steel, day and night, sit
between these (5th to 95th percentile of 85). They're where to look twice,
not targets to push a picture to:

| Number | Finished film | Read it as |
|---|---|---|
| mean luma | 0.26 to 0.47 | a talking head on YouTube sits higher, 0.40 to 0.60; a night scene lower, on purpose |
| 95th percentile | 0.56 to 0.91 | under 0.55 looks dull, unless it's night |
| 5th to 95th spread | 0.46 to 0.81 | under 0.45 looks flat |
| crushed blacks, clipped whites | | each under 1% |
| saturation | 0.07 to 0.22 | under 0.06 looks washed out, over 0.25 pushed, which can be the point |
| skin | 1° to 9° toward yellow | pinker is the camera, not the person |

`skin` in `scopes` counts pixels of skin's colour, so with no face in the
frame, or brown wood behind one, ignore it and look.

Done when the stills hold up against section 3's list, neighbours sit
together, and anything outside the ranges has a reason you can name (night,
the brief, a reference). If something is still wrong after three rounds, say
what and why, and move on: a scene shot straight into the sun can't be fixed
without burning it. Show the user a still before and after.

## Making the looks

`looks.ts` writes the `.cube` files: `bun plugin/skills/color-grade/looks.ts`.
They're ours and MIT.
