# The film grade

`color_grade` grades a project's footage as a film's colourist would. It
reads each picture and fits a white balance, a tone curve, density and
saturation to it, then puts each face right on its own. Two shots get two
different grades and land in the same place. A look does the opposite: one
fixed change laid over every shot, right or wrong.

The maths is in `packages/grade/src/`: `film.ts` fits, `film-read.ts` reads,
`film-tone.ts` has the curve and `film-aims.ts` the moods, the light and
skin. The answer is ordinary `grade` settings a person can change in the
colour tab, with no LUT behind them.

## 1. Where the aims come from

Three kinds of evidence, each for what it can show:

- **Finished films against their camera footage.** 133 shots, 107 of [Tears
  of Steel](https://mango.blender.org) and 26 of Sparks, whose ungraded
  frames are public. They say blacks go deeper, midtones nearly hold, and
  vivid colours get denser instead of louder. Valkaama and Pioneer One, two
  independent films, gave `moody` and `crisp` their direction.
- **239 camera videos** from Wikimedia Commons. Four in five read within half
  a stop of a neutral light, so a strong reading is a real lamp or a camera
  set wrong, and nothing in the pixels says which.
- **Blind rankings.** Judges who don't know which grade is which put the
  versions of a still in order ([the blind comparison](#the-blind-comparison)). They
  settled how far each aim goes. Clean whites, open blacks and moderate
  contrast win. A cast, burnt whites and crushed shade lose. They ranked the
  colourist of Tears of Steel low for its yellow and teal, so being near
  that colourist isn't the goal.

## 2. How a project is graded

1. **Read.** Frames of each shot, through the clip's own `input`, exposure,
   temperature and tint. YuNet finds the faces. Screens, slides and drawings
   are left alone, and so is a grade somebody made or changed by hand: a fit
   signs its work in `fitted`, and anything it didn't sign isn't its own.
   A clip that cuts to another picture is reported with the times, since one
   grade can't suit both. In a long clip only the keyframes are read, and
   every frame just where two of them differ (`cutsBetween`): 1 to 3 s more
   for two or three minutes of 1080p, 8 s for two minutes of 4K at 60 fps
   from a phone. It stops at 20 cuts. A shot that starts and ends between two
   keyframes is missed, and so can be a slow dissolve inside a long clip. A
   flash isn't reported: the same picture is back within a quarter of a second.
2. **Share.** Cuts from one take, in the same light (`sameLight`), get one
   curve and one balance, so a jump cut doesn't show. In one of `places`,
   somebody who sees the clips says they're one room, one light and one camera
   setting, and that decides: they share whatever file they're from and
   however they read. A reading moves with what's in view, and 12 of 20 pairs
   of stretches of one video fail `sameLight`. The reply's `apart` lists the
   clips that fail it. Clips that differ in `input`, exposure, temperature,
   tint or what was said of them are still fitted apart. A second camera in
   the room is a second place, with a `cast` of its own.
3. **Light** (`whiteBalance`). The light is where the warmth and green of the
   brightest pixels gather. A clear sky doesn't count, because taking its
   blue out turns it grey. `auto` takes out half of the likeliest cast, no
   more than 0.225 stops of warmth. Whoever can see the picture settles the
   rest: `light: "white"`, `light: "keep"`, or `white`, a spot on something
   white. The mark in `fitted` keeps what they said, with the film and the
   strength, so the next grade of that clip holds to it until somebody says
   something else. A spot is kept as its colour. What the reply says the light
   reads is what `color_read` says of it
   ([one reading, and where it isn't used](#one-reading-of-the-light)).

   `cast` is what the camera put in, in stops: all of it goes, at any
   `strength`, and nothing the engine reads is added to it. It all goes in the clip's
   own `temperature` and `tint`, which work in scene light, up to 3 stops of
   orange or blue and 1.5 of green or magenta. A grade from before they reached
   that far has the part past one stop (half a stop of green) in the fit's
   gains, its stops in the mark as `cast:`, and a later `light` of `auto` or
   `keep` leaves it there. The film's own warmth still goes on top.

   Both `cast` and `exposure` set the clip's `rolloff` to 1, unless it has one
   already, so what they take out fades toward white as the camera's own curve
   faded it ([below](#a-cameras-roll-off)).
4. **Tone** (`toneAims`, `toneCurve`). One smooth S of four numbers, because a
   curve through many points runs on each channel and turned a red chair
   green. Blacks go down and never up. A dim picture's middle gets some
   light, and a black backdrop, a night and a white room stay what they are.
   A face counts most of all.
5. **Colour** (`density.ts`). Film makes colour with dyes that take light
   away, so a vivid colour gets deeper. Hues hold through the curve, paper
   white takes no tint, and saturation is fitted to film's: more for a dull
   picture, less for a loud one. A black and white picture stays so.
6. **People.** Each shot's faces get a colour warp of their own, most of the
   way into film's range of skin, and the vignette is centred on them.
   `relight` puts a soft window of light on people in shade.

Steps 4 and 5 run six times in a loop through the same pixel maths the
render uses. `temperature`, `tint` and `exposure` stay as the clip has them,
and the fit's own balance goes in `gainR/G/B`. So grading a graded clip gives
the same grade. Only `cast` and `exposure` replace them, and both say how the
clip should be against the camera's picture, so the same call twice changes
nothing.

A call that names `clips` grades them whatever they are. `places` doesn't: a
call that puts a whole video in places leaves a grade made by hand, a screen,
a slide and a blended insert as they are, and lists them. `in_no_place` names
the clips it left out that nothing has graded, which stand out beside the
rest. All the places are saved as one edit. Nothing marks a clip as part of a
place, so a later call without `places` shares by file and light again.

**How bright a picture is as its camera made it.** `stopsOff` reads it against
79 of the blind comparison's clips, those that aren't log or a drawing: the
mean of how far its luma's 50th, 75th and 95th percentiles are from their
medians, 0.43, 0.61 and 0.835, in stops. They're counted where light adds up,
behind the camera's roll-off or a log input's display curve, so an `exposure`
that's sent moves the reading by as much. Half of the clips read within 0.4.
The same clips made too dark or too light, with a camera's soft shoulder:

| Clips | Read more than 0.9 darker | More than 0.8 lighter | Of those, right within half a stop when all of it is sent back |
|---|---|---|---|
| as they came | 13% | 8% | |
| 1 to 2 stops too dark | 78% | | 67% |
| 0.7 to 1.5 stops too light | | 62% | 83% |

Read off the levels as shown instead it finds about as many, but falls 0.3 of a
stop short on the light ones, where this falls 0.1.

A model fitted to more percentiles and the burnt share did no better on clips
it hadn't seen. The good clips that read far off are a night, a dark wall, a
deep sky or a screen, so it takes somebody who sees the picture: past those
limits a doubt says by how much, what can be why and what `exposure` would put
it back, and `exposure: 0` says it's right. Past 3 stops it gives no number.
Half of the 24 clips with a face have it at a luma of 0.34 to 0.50. A flat, dull
picture can be haze or too little light as well as log, and its doubt says so.

### A camera's roll-off

A camera's curve flattens what's near white, and a cast with it. On 38
surfaces of 12 clips no one graded, each lit from a mid tone up to near white,
this much of the mid tone's warmth or blue was left, by the level of the
brightest channel:

| Brightest channel | 0.73 | 0.78 | 0.83 | 0.88 | 0.92 | 0.96 | 0.98 |
|---|---|---|---|---|---|---|---|
| Left, the middle surface | 94% | 88% | 78% | 74% | 60% | 49% | 44% |
| Left through `rolloff` | 96% | 88% | 79% | 68% | 57% | 49% | 44% |

Cameras differ: the middle half of the surfaces ran from 51% to 88% at 0.88.
Even so, a roll-off fitted without a clip fits that clip better than none on
10 of the 12. A cast taken out by the same number of stops at every level
turned white letters cream, a white door pale blue and clouds yellow, and
agents who had measured the cast right then sent less of it. With `rolloff` a
white at 0.85 comes out neutral from a camera 0.8 stops too blue; without it,
0.3 stops orange. `color_read` takes its readings back through the same curve,
so a white thing's can be given to `cast` as it is.

A white the camera burnt has no cast left at all, so `rolloff` alone still
turned clouds cream. A colour whose least channel is over 0.8 is a white, all
of one at 1, and as far as a cast's going takes it past neutral, it comes
back. Casts of 0.5 to 0.9 stops of warmth and 0.3 of green were planted in 76
of the comparison's clips and taken out again by the same number. This is how
far off the clip's own warmth a pixel then was, in stops, by its least channel:

| Least channel | 0.4 to 0.65 | 0.75 to 0.85 | 0.85 to 0.93 | 0.93 to 0.98 | over 0.98 |
|---|---|---|---|---|---|
| `rolloff` alone | 0.01 | 0.05 | 0.10 | 0.11 | 0.07 |
| with whites held | 0.01 | 0.05 | 0.05 | 0.03 | 0.01 |

What's near white came out nearer to the clip it came from on 52 of the 76,
and further on none.

### One reading of the light

`color_read`, `color_grade`'s reply and `light: "white"` read the light of a
picture the same way (`cameraLight`): off what's bright, back through the
camera's roll-off, with what's near white left out when a fifth of the picture
isn't. `white` says the camera was set wrong, so there it takes a light far
from neutral as likelier. Before, `color_grade` read the picture as shown, near
white and all, and saw too little of a cast. Three rounds of the casts
`eval:eyes` plants, the clips graded both ways:

| | As shown | One reading |
|---|---|---|
| casts put right by `light: "white"` | 24 of 72 | 34 of 72 |
| clips in coloured light it didn't move | 4 of 15 | 4 of 15 |
| other good clips it didn't move | 31 of 45 | 23 of 45 |

On ten rounds of those casts, worked out on the clips' pixels, 83 of 240 read
right against 61. The last row is the price: `white` on a clip that has no cast
moves it more often, so it's for one that has.

Two things still go by the picture as it's shown (`shown`):

- **`auto`.** Judges who didn't know which was which ranked it with the one
  reading under what it was: over it on 30 of 74 answers (41%, 28 to 54; 37
  stills of 33 videos, those where the two could be told apart, two judges
  each). Nobody has said there's a cast there, and in most clips what's near
  white is what's white: without it a beach was read off its sand, and came out
  blue. So `auto`'s grades are what they were.
- **Which cuts share a grade** (`sameLight`). Its limits were measured with
  that reading. It puts 22 of 25 pairs of one place together, and the other 19.

## 3. The bench

`bun run bench:grade` scores each method on 42 shots of Tears of Steel, with
`evals/grade-checks.ts`. *Correct* is clipping, crushing, exposure, skin,
one colour across a face, the tint of blacks and whites, the scene's light
and the colour kept. *Good* is contrast, blacks, highlight roll-off, colour
density and skin standing apart. The bars were set by measuring that film's
finished shots, so the first row isn't a surprise, and they are one film's
taste. The bench catches a grade that breaks something. Which grade people
would pick is the blind comparison's job, and that's what the aims follow
where the two disagree. It exits with 1 when the colourist passes under 85%
on either score, a bad grade passes both on over 25%, or `natural` passes
both on under 55%.

| Method | Correct | Good | Both | ΔE2000 to the colourist | Fails most on |
|---|---|---|---|---|---|
| colourist | 90% | 100% | 90% | 0.0 | skin (2), tint of blacks and whites (2) |
| film natural | 69% | 90% | 64% | 8.8 | tint of blacks and whites (10), colour kept (3) |
| film warm | 79% | 93% | 74% | 8.3 | tint of blacks and whites (6), colour kept (3) |
| film moody | 57% | 86% | 55% | 8.3 | colour kept (10), tint of blacks and whites (4) |
| film crisp | 69% | 86% | 60% | 9.2 | tint of blacks and whites (10), blacks (4) |
| film off | 38% | 21% | 5% | 10.3 | blacks (32), clipping (12) |
| nothing done | 52% | 19% | 7% | 9.0 | contrast (24), blacks (18) |
| look clean | 55% | 33% | 19% | 9.0 | contrast (21), skin (12) |
| look punchy | 45% | 33% | 21% | 9.5 | tint of blacks and whites (16), contrast (12) |
| look warm-film | 48% | 5% | 2% | 9.3 | blacks (32), contrast (23) |
| look teal-orange | 48% | 38% | 19% | 9.2 | contrast (16), one face, one colour (12) |
| look faded | 21% | 0% | 0% | 10.7 | blacks (42), contrast (41) |
| oversaturated | 21% | 2% | 2% | 10.9 | colour density (32), tint of blacks and whites (24) |
| crushed | 0% | 0% | 0% | 12.2 | crushing (41), blacks (41) |
| green cast | 21% | 7% | 0% | 11.5 | tint of blacks and whites (28), contrast (22) |
| sepia | 5% | 12% | 0% | 9.8 | colour kept (40), contrast (24) |

**Why `natural` scores 64% when the first film grade scored 86%.** Ten of its
shots fail on the tint of their blacks and whites, against two before, and
nine of those ten have blacks slightly too magenta. The first grade took more
of a cast out. This one leaves most of it, because it can't tell a cast from
the scene's light: five of the ten fail before any grade. So part of the fall
is a real fault that `light: "white"` is there for, and part is taste. The
first grade was fitted to this colourist, whose finish blind judges ranked
last of six on other shots of the same film. They rank `natural` over the
first grade 83% of the time ([the blind comparison](#the-blind-comparison)).

A shot has to pass every check of a score to count. `film: "off"` only puts
the camera's faults right, so it isn't meant to pass *good*.

How much of a camera fault each takes out, the same shot graded with the
fault and without:

| Fault | as it reads | light "white" |
|---|---|---|
| one stop under | 6% | 9% |
| one stop over | 16% | 6% |
| too warm | -2% | 48% |
| too blue | -21% | -14% |
| green | 4% | 64% |
| magenta | 9% | 52% |

Left on `auto` it takes out little, on purpose: to the numbers a wrong white
balance is lamplight or dusk, and an underexposed day is night. Whoever sees
the picture says which with `light` or `white`, and sets `exposure` for a day
that's too dark. `bun evals/blind/faults.ts` measures the same on ordinary
camera videos ([evals/README.md](../evals/README.md)).

### The blind comparison

`bun run eval:blind` asks which grade people would pick. Judges get a still
graded six ways, unlabelled and in a new order each time, and rank them
([evals/README.md](../evals/README.md) has the method).
`natural` is `color_grade`'s default, `warm` another of its films, `apple`
Apple's auto-enhance and `camera` the picture untouched. `pr981` is the first
film grade and `staging` what came before it, the automatic balance and the
`clean` look. The last test, on 29 videos nobody had tuned on, with the
engine as it is now (24 December 2026):

| Against | natural was ranked higher |
|---|---|
| apple | 66% (53 to 78) |
| warm | 78% (66 to 88) |
| pr981 | 83% (71 to 93) |
| camera | 83% (72 to 91) |
| staging | 86% (76 to 95) |

| Version | Mean place | First | Last | Deliver as it is | Send back |
|---|---|---|---|---|---|
| natural | 2.05 (1.78 to 2.34) | 40% | 0% | 71% (59 to 83) | 2% |
| apple | 2.78 (2.43 to 3.14) | 26% | 2% | 40% (28 to 52) | 7% |
| warm | 3.05 (2.66 to 3.43) | 16% | 7% | 43% (31 to 55) | 5% |
| pr981 | 4.12 (3.59 to 4.62) | 10% | 24% | 22% (10 to 36) | 33% |
| camera | 4.26 (3.90 to 4.64) | 3% | 22% | 10% (2 to 21) | 21% |
| staging | 4.74 (4.28 to 5.19) | 5% | 45% | 12% (5 to 21) | 57% |

"Deliver" and "send back" are the judge's verdict on that still alone. The
ranges are 95%, over videos. The judges were Claude Sonnet 5.6 agents, not
people, and each still had one judge.

`natural`'s faults in their notes are highlights that run hot and shadows
that are heavy in a picture with hard light. It was sent back once, for a
phone video of trees that was harsh before it was graded.

## 4. What the numbers can't see

- **Whether an orange picture is a lamp or a mistake.** The reply's `doubts`
  says so, and the agent has to look. The same goes for a dark one: a night, or
  a day shot too dark, which `exposure` puts right.
- **Small smears.** A hue edge along hair, or a sky in two blues, passes
  every check. The playbook has the agent look at full-size stills.
- **Taste.** The judges rank ordinary footage. A deliberate silent-film or
  neon grade would lose.
- **Exact colours.** A brand, a product or paint is outside what a fitted
  grade promises. Compare a still with the original.

## 5. The film's numbers and `scopes`

`scopes` with `targets: true` used to aim for skin within 5° of the
skin-tone line and a mean saturation of 0.15 to 0.35. The finished film
meets the first on 21% of its shots and the second on 19%: skin sits 1° to 9°
toward yellow, and saturation at 0.07 to 0.22. An agent that chased the old
numbers oversaturated everything. The aims, the playbook and the reviewer
now use the film's.

## 6. Footage and licences

None of it is in the repo. The bench fetches about 330 MB once into
`MOCKINGBIRD_BENCH_COLOUR` or `~/.cache/mockingbird-bench/colour`.

| Footage | Used for | Licence |
|---|---|---|
| Tears of Steel, ungraded and finished frames ([media.xiph.org](https://media.xiph.org/tearsofsteel/)) | the aims, the bench | CC-BY 3.0, (CC) Blender Foundation, mango.blender.org |
| Sparks, ungraded and finished frames ([Netflix Open Content](https://opencontent.netflix.com/)) | the aims | CC BY 4.0 |
| 339 camera videos from Wikimedia Commons | the blind comparison, how far lights are off neutral | each one's own, listed in `evals/blind/videos-*.tsv` |
| [Valkaama](http://www.valkaama.com/), Tim Baumann | `moody`'s numbers | CC BY-SA 3.0 |
| [Pioneer One](https://web.archive.org/web/20111230205446/http://www.pioneerone.tv/), episode 1 | `crisp`'s numbers | CC BY-NC-SA 3.0. Measured only: no frame of it is in the repo or fetched by the bench |

`bench/grade-shots.json` lists each shot's files, its frame in the finished
film and the faces in it, boxed by hand: finding skin by colour takes warm
wood and stone for a face.
