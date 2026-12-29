---
name: color-grade
description: A video's colour, worked on as a film's colourist does. `color_read` shows the shots and measures the things you name in them, `color_grade` grades the whole project in one call; this page is how to tell a camera's fault from the light, say it exactly, leave alone what's right, and have it checked, then grading by hand, one look across cuts, matching a reference frame, and finishing with grain and glow. Helps with any footage's colour, when the user asks for a grade, a look or a film feel or gives a reference, or when the reviewer reports a video's colour.
---

# Colour grade

The engine measures a picture exactly and doesn't know what anything in it
is. You know what things are and can't measure them. So you name things, the
engine measures them, and where the two of you disagree is the question to
settle: is that the camera, or the light?

How the picture should feel is yours and the user's to decide. A neon night,
black and white or a bleached memory can all be right.

## 1. Grade the project

**Quick, for a clip or two, or one take:** `color_grade {project}`, open its
`sheets` (section 3), read its `doubts`. It fits a balance, a curve and
film's colour to each shot. It can't tell a camera set wrong from a lamp, so
it takes out only a little of a cast. Find one thing you know the colour of:
if it looks right you're done, and if not, measure it (steps 3 to 5).

**Anything more** takes six steps, about five to eight calls for six clips.

### Step 1: group by place

`color_read {project}` shows every shot in cut order on a strip, large
stills, and a line of facts for each shot. If one reads as log with no
`input`, do section 5 first and read again.

A place is one room, one light and one camera setting. Its clips share a
grade whatever file they're from, so a cut inside it doesn't jump. A second
camera in the room is a second place. So is a clip whose colour or exposure
is off when its neighbours' isn't, since a place has one `cast` and one
`exposure`.

### Step 2: look

Open a still of each place at full size, then the strip for what's beside it.
A still that didn't fit the reply is at its path, or comes with `clips`. On a
project that's graded already, `camera: true` shows what the camera made. A
clip that `cuts to another picture` is several shots, and its still may be a
dissolve: `frames` shows the rest, and `edit` splits it if one grade won't do.

The reply has numbers too. Answer these from the pictures before you go by
them, or you'll bend what you see to fit:

- What is it: day or night, indoors or out? What's said, and what's the mood?
- What lights it? Look for a lamp, a low sun, neon, a coloured wall or
  leaves, in view or implied. The time it was filmed helps, though a camera's
  clock can be wrong or in UTC.
- Who or what matters in it?

### Step 3: name

Pick two or three things in each place whose colour you know: a white shirt,
paper, a plate, grey concrete. One alone misleads: a road or steel mirrors
the sky, and a shirt in shade is lit by it.

- Take things in the main light, the one the people are in, and in the middle
  tones, luma 0.3 to 0.85. **The brightest white is the worst witness:** a
  camera's curve takes the colour out of it. In a picture 0.9 stops too orange
  a banner at luma 0.98 read 0.07, and a grey collar at 0.71 read 0.74.
- Not a caption, a logo or a QR code drawn on the video: no light fell on it.
- Name the same thing in the shot next to it, under the same `name`: the
  reply says how far apart the two are.
- Nothing white or grey (a third of the stills we tried)? Use a neighbour
  from the same place, or a pale thing whose colour you know, with its hex.
- A colour that must stay exact, a brand's or a product's, is a thing too.

### Step 4: measure

```json
{ "project": "/abs/trip.json", "things": [
  { "name": "shirt", "clip": "c1", "x": 0.42, "y": 0.61, "is": "white" },
  { "name": "shirt", "clip": "c2", "x": 0.55, "y": 0.58, "is": "white" },
  { "name": "wall", "clip": "c4", "x": 0.80, "y": 0.30, "is": "#f3ead8" }
] }
```

`color_read` takes 16 things a call, so do every place at once. `x` and `y`
are where the thing is in that clip's still, 0 to 1 across and down. The
square it measures is small: **look at the crops**, and send again a point
that missed or came back with a doubt.

**Where a reading and your eyes disagree, settle it.** An agent in our trials
called a picture fine, "a blue backdrop", while the grey shirt it had just
named read a full stop blue. Don't explain the number away: check the crop,
measure a second thing, and the same thing in the next shot.

| What you have | Most likely | Say |
|---|---|---|
| Things you're sure of read off the same way, and nothing there colours the light | the camera | `cast`, all of what they read |
| The same, with a lamp, a low sun, neon or a coloured wall lighting them | the light | `light: "keep"` |
| Coloured light, but the next shot in the same room reads otherwise | the camera, in the odd one | `cast` on that one: the difference |
| It looks tinted, and the things in it read neutral | the place: sand, leaves, paint | nothing |
| Things in one shot disagree | two lights, or a wrong name | don't average: drop the wrong name, or go by the thing in the people's light |
| Nothing to name and no neighbour | your eyes and the engine's reading are all there is | that reading as `cast` if both see the same cast; if not, nothing, and flag it |

One thing alone was off by about half a stop in our trials, and so was the
engine's reading of the light, which as a rule shows only part of a strong
cast. A small number from one of them (under 0.3 of orange or blue, 0.12 of
green or magenta) isn't yet a fault.

**Exposure isn't read off a white thing**: white in shade is dark, and right.
Judge it by what the shot is, its tones, its faces and its neighbours. The
same thing in the same light in the next shot gives the difference in stops.
A mid grey at luma 0.30 goes to 0.40 one stop up and 0.22 one stop down. What
burnt out doesn't come back.

### Step 5: decide

One call for all the places, saved as one edit:

```json
{ "project": "/abs/trip.json", "places": [
  { "clips": ["c1", "c3"], "cast": { "blue": 0.8, "green": 0.15 } },
  { "clips": ["c2"] },
  { "clips": ["c4", "c5"], "light": "keep" },
  { "clips": ["c6"], "exposure": 1.2 }
] }
```

- **Every clip you want graded goes in a place**, a lone one in its own: a
  clip in none isn't touched. One that's right needs nothing said.
- **Give the whole reading, from the camera's picture**, not from the picture
  as it stands now. Agents who had seen the number tended to take out half,
  and `cast` takes out what you say and no more. The film's own warmth goes on
  top, 0.06 of orange in `natural` and 0.3 in `warm`: that isn't a miss.
- Open the `sheets`, and read `doubts` and `apart`, the clips that read
  unlike the first of their place. If one missed, send its place again.

### Step 6: a fresh check

Agents who checked their own correction called 17 of 18 fine, so a second
look of yours finds little. If the **reviewer** gets the render next, that's
the check. If not, run `color_read {project}` again and give a new agent the
paths of the strip and the stills in cut order, and the mood. Ask which shots
have a wrong colour or brightness, or stand out from the one beside them. Don't
say what you changed. Settle what it finds as in step 4.

With no second agent in your client, measure a thing in each place that you
haven't used yet, read the strip from the last shot to the first, and tell
the user nobody else has checked it.

**Ask the user** at most two questions a video, only for a fact no frame can
settle: "is that wall white or cream?" Flag the rest in your report to them.

## 2. Say what you see

Each goes in a place or beside `clips`, but `white` only beside `clips`.

| You see | Send | What it does |
|---|---|---|
| A cast you've measured | `cast: {blue: 0.7}`, `orange` or `blue` to 3 stops, `green` or `magenta` to 1.5 | takes out exactly that, at any `strength`. A new one replaces the last; `{}` says the camera had it right |
| A shot made too dark or too bright | `exposure`: 1 is a stop up, -1 a stop down, 0 clears it | the grade builds on it. Left alone it lifts a dark picture by a third or less, since it could be night |
| Light that really is coloured | `light: "keep"` | leaves it as the camera saw it |
| One white or grey spot you're sure of | `white: {x, y}`, a point in the sheet's picture | reads the light off it and takes all of it out |
| A cast, and no reading to give | `light: "white"` | takes out most of what the engine reads. Not with a blue sky in view: it takes much of the blue |
| People in shade in front of something bright | `relight: 1` to `1.5` | a soft window of light that follows their faces. Not for dark skin in good light: that's right as it is. None on a clip with camera moves, `reverse` or `freeze` |
| Right, but too much | `strength: 0.6` to `0.8` | goes back toward the camera's picture |
| Night that came out as day | `strength: 0.5`, or `film: "moody"` | keeps it dark |

A clip remembers what you said of its light, its `film` and its `strength`,
and later calls hold to it. `light: "auto"` forgets a `white` or a `keep`, and
leaves a `cast` as it is: only `cast: {}` takes that off.

`left_alone` lists what wasn't graded, and why, such as a screen, a drawing or
a grade somebody made by hand. `clips` grades one anyway; `places` never does.
Dashboards and colourful title pages can pass for footage and get graded: put
their colours back with `edit`'s `set`.

`film` picks which finished films it aims at. `film: "all"` draws the four
side by side and saves nothing, to show the user when the look isn't settled:

| `film` | Looks like | Could suit |
|---|---|---|
| `natural` (default) | the light put right, soft highlights, deep but open shadows | nearly everything: talking heads, vlogs, travel, product films |
| `warm` | golden skin and highlights, a little teal in the shade | food, family, weddings, a summer evening |
| `moody` | low key, thin and slightly cold colour | drama, a tense or quiet story, night |
| `crisp` | bright, clean and neutral, deep black | news, tech, documentary, winter |
| `off` | only the camera's faults put right | a shot you'll grade by hand |

With `places`, say it in each; two films in one video show at the cut. A file
in no project, `{clip: {path, from, to}}`, gets its `effect` back, unsaved.

## 3. Judge the sheets

Each numbered pair is a clip before and after. Open them at full size: people
first, then sky, whites and blacks. In blind rankings of 800 sheets, these
sent a picture back:

- **Skin** that's pink, orange, green or grey, or a face you can't read. A
  face can be dark because the person is: does it look alive?
- **Whites** with a colour in them when the light has none, or gone grey.
- **A sky** that went grey, cyan or navy, or shows bands.
- **Shadows** you can't see into, or that turned blue or milky.
- **Colour** you notice before the person: neon grass, a flat red jacket.

A picture that was good already should hardly change. When the before is
better, use a lower `strength`: on vivid sky and sea at noon, judges put the
untouched picture first about four times in ten. Look in full-size `frames`
for edges of the wrong colour along hair, and noise in lifted shadows. No
fitted grade keeps a colour exact: for that, `film: "off"` or grade by hand.

## 4. By hand

What `color_grade` writes is an ordinary `grade`, which the person can change
in the colour tab too. `effects` lists every setting and its range. `edit`'s
`set` replaces all of a clip's `effects`, so read them and send the others too:

```json
{ "op": "set", "id": "c1", "effects": [
  { "name": "denoise", "amount": 0.5 },
  { "name": "grade", "input": "slog3", "exposure": 0.3, "curve": "0/0 0.25/0.21 0.75/0.78 1/0.99", "saturation": 0.95 }
] }
```

- **Settings**: exposure, `temperature` (above 0 warms) and `tint`; tone and
  curves; wheels; `cdl*`; `density`, which makes vivid colours deeper, not
  louder; hue and saturation curves; `vibrance`, `saturation`; a LUT.
- **A window.** A second `grade` with a `mask` (an `ellipse`, a `rect`, a
  `polygon` or the `subject`) changes one part of the picture. `feather`
  softens its edge and `path` moves it (`track` gives one).
- **One colour.** `warp: "c83c2e>b8402f"` moves the colours near the first to
  the second. On skin, a hue curve leaves an edge round the face; a warp
  doesn't.
- **Other apps.** `color_lut` `import` reads a colourist's CDL (`.cdl`, `.cc`,
  `.ccc`, an EDL) as `cdl*` settings, `export` writes a grade as a `.cube` or a
  CDL, and `hald` makes an image to grade elsewhere and `import` back.

A second `color_grade` that names the clip keeps its input, exposure,
temperature, tint and finishing (`cast` and `exposure` replace theirs) and
fits the rest again, so other changes by hand are lost.

## 5. Log and HDR footage

Nothing guesses which camera made a log clip, and a very flat Rec.709 picture
measures the same as dark log. Ask the user which camera and profile if the
file doesn't say, and set the `grade`'s `input`: `slog3` (Sony S-Log3,
S-Gamut3.Cine), `vlog` (Panasonic), `clog3` (Canon Log 3), `logc3` (ARRI
LogC3, EI 800), `applelog` (iPhone Apple Log). Anything else is `rec709`. A
phone's HDR is brought to SDR first, so grade the picture you're shown.

## 6. Across the cuts

Read the strip in order. A shot that stands out moves toward the others, not
the others toward it. Name one thing that's in both, and `color_read` says how
much warmer, greener or darker it is: that's the `cast` and `exposure` to
give the odd one, on top of any the others have. If it still doesn't sit, use
section 7 with a rendered moment of the good shot as the `reference` and
`contentTolerance` 0.8. A cut to a different picture on purpose (a screen,
b-roll, a card) keeps its own look.

## 7. Match a reference

The user gives a frame or a video with the look they want. Only measure it;
never copy its footage.

1. **Pick the stretch** that has the look, with `scenes` and `frames`, without
   titles, credits and black: the reference's `from` and `to`.
2. **Match.** `color_match {reference, clip, base}` with `base` the clip's
   grade now. The reply's `effect` is the whole new `grade`, not yet saved.
3. **Read the reply.** `before` and `after` start with the distance in JNDs,
   which compares two tries on one clip and isn't a mark to reach. `residual`
   over about 3 means much of the look is in a LUT the person can't tune. Look
   at whatever has a low `confidence`. If `checks` has `folds` over 0 or
   `monotone: false`, raise `smoothness`. "Tone not matched" in `notes` means
   one is log and the other isn't, so set `input`.
4. **Look** at a frame of the result beside the reference before you save. A
   lower distance never makes up for a picture that looks wrong.
5. **Adjust.** `contentTolerance` up when the reference shows other things
   than the clip, `skinLock` down for a face that mustn't drift, `strength`
   0.6 to 0.8 when it's too much, `mode: exact` for one LUT and no settings.
6. **Save** with `edit`'s `set`, then match the other shots to this one.

## 8. Looks, LUTs and finishing

The free looks (`clean`, `punchy`, `warm-film`, `teal-orange`, `faded`) know
nothing about the picture: over a graded scene they're a tint, and `lookMix`
says how much. A LUT of the user's own comes in with `color_lut` `import`,
then `lut` and `lutMix`. Both run after the correction.

The texture of film goes on last. Starting points, not measured, and none of
it on a screen or slides: `grain` 0.1 to 0.3; `halation` 0.2 to 0.4 and
`bloom` 0.1 to 0.3 where bright lights should glow; `diffusion` 0.1 to 0.2 to
soften skin; `sharpen` 0.3 to 0.6 on a soft webcam.

## 9. Render and check

Render, then full-size `frames` of every scene, and `scopes` over each clip's
span. Finished shots of Tears of Steel, day and night, sit between these (5th
to 95th percentile of 85). They're where to look twice, not targets:

| Number | Finished film | Read it as |
|---|---|---|
| mean luma | 0.26 to 0.47 | a talking head on YouTube sits at 0.40 to 0.60, a night scene lower |
| 95th percentile | 0.56 to 0.91 | under 0.55 looks dull, unless it's night |
| 5th to 95th spread | 0.46 to 0.81 | under 0.45 looks flat |
| crushed blacks, clipped whites | | each under 1% |
| saturation | 0.07 to 0.22 | under 0.06 looks washed out, over 0.25 pushed |
| skin | 1° to 9° toward yellow | brown wood counts as skin too: with no face, ignore it |

Done when the stills hold up against section 3, neighbours sit together, and
anything outside the ranges has a reason you can name. Still wrong after three
rounds? Say what and why, and move on. Show the user a still before and after.
