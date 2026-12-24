# The colour bench

Two questions, two tools. `bun run eval:blind` asks which grade people
would pick. `bun run bench:colour` measures the reference match. The film
grade's own bench, `bench:grade`, is in [COLOUR_FILM.md](./COLOUR_FILM.md#3-the-bench).

## A. The blind comparison

Judges get a still graded six ways, unlabelled and in a new order each time,
and rank them ([evals/README.md](../evals/README.md) has the method).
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

## B. The reference match on real pairs

`bench/colour.ts` (#578) is modelled on color-grade-ai's `eval_scenes.py`
(MIT, see [NOTICE.md](../NOTICE.md)) and takes about 40 s on this Mac (Apple
Silicon). Each pair is matched with `matchFiles`, as `color_match` runs it, and the
clip is then rendered through the grade it returns, with the same filter
`render` uses (it ends in 8-bit 4:2:0). Every number but chroma lost is read before the
grade and after it. The bench reads the clip before and after with one reader of its own, so the two are the same pixels: 30 frames at 320 wide in 16-bit RGB, bars not cropped.

| Measure | How |
|---|---|
| Distance | `compare(clip, reference).sw`: sliced W2 in Oklab over 30 frames of the clip and 60 of the reference, in JNDs (ΔE_OK 0.02). Under 1 isn't noticeable |
| Tone, Colour | The same distance on lightness alone (`swTone`) and on Oklab a and b alone (`swColour`) |
| Skin colour | The mean colour of the clip's skin pixels (`regionsOf` on the clip before the grade, the same pixels read after it) against the reference's, on a and b only, in JNDs. n/a when either has under the share of skin the match needs (`SKIN_MIN`) |
| Banding | Five frames at full size, as 8-bit luma codes. The pixels the clip has dark (under 0.3 of the video range) and smooth (no 4-neighbour more than 2 codes away) are read before and after the grade. A level between their 1st and 99th percentiles is starved when it holds under a quarter of the mean of the seven levels round it, counted over the whole 8-bit range, so a thin tail past the 1st percentile is part of its last level's neighbours (#574). Banding is the starved share, each level weighted by that local mean, so a starved run where most of the pixels sit counts most (`banding` in `metrics.ts`). A grade that stretches a gradient by a slope `s` starves about `1 − 1/s` of them, and the steps between the rest show as rings. n/a under 5 levels or under 100 pixels a level: flat colours, as in colour bars |
| Chroma lost | Of the clip's pixels with OkLCh chroma over 0.1 (vivid: a blue flight suit, a red bar, not skin), the share whose chroma the grade took under half (`chromaLost`, pixel by pixel). 100% is every vivid colour gone grey |

The pairs:

| Pair | Reference | Clip |
|---|---|---|
| bars to a teal-orange copy | the clip through the `teal-orange` look, made by the bench | `bench/fixtures/clip.mp4` (colour bars) |
| bars to Tears of Steel | `tos-720p.mov`, 172 to 182 s | `bench/fixtures/clip.mp4` |
| NASA interview to Tears of Steel | `tos-720p.mov`, 172 to 182 s | `nasa-fuhrmann.webm`, 30 to 40 s |

The footage isn't in the repo. The bench reads it from
`MOCKINGBIRD_BENCH_COLOUR`, or `~/.cache/mockingbird-bench/colour`, and skips
a pair whose files aren't there, saying so. To fetch them:

```sh
mkdir -p ~/.cache/mockingbird-bench/colour && cd ~/.cache/mockingbird-bench/colour
# Tears of Steel, Blender Foundation, CC-BY 3.0 (mango.blender.org)
curl -L -o tos-720p.mov https://download.blender.org/demo/movies/ToS/tears_of_steel_720p.mov
# NASA Astronaut Candidate Adam Fuhrmann Resource Reel (jsc2025m000162), public domain
curl -L -o nasa-fuhrmann.webm "https://upload.wikimedia.org/wikipedia/commons/f/f5/NASA_Astronaut_Candidate_Adam_Fuhrmann_Resource_Reel_%28jsc2025m000162%29.webm"
```

The interview is a talking head on a near-black backdrop in a blue flight
suit, and the film's scene is a warm interior with no saturated blue: a
match that copies the film's colour cloud has to stretch the backdrop and
lose the suit. The bench runs the match in a temporary `MOCKINGBIRD_HOME`,
so the LUTs it saves never reach the user's library.

Before #574, on this Mac:

| Pair | Distance (JND) | Banding | Chroma lost | Time |
|---|---|---|---|---|
| bars to a teal-orange copy | 1.3 → 0.7 | n/a | 0% | 7.4 s |
| bars to Tears of Steel | 17.1 → 2.6 | n/a | 100% | 7.5 s |
| NASA interview to Tears of Steel | 13.7 → 1.4 | 0% → 50% | 100% | 8.1 s |

The distances fall a long way, and the picture is still wrong: the backdrop
is stretched into rings and every vivid colour is gone.

After #574, with the match by region
([COLOUR_MATCH.md](./COLOUR_MATCH.md#6-results) has the global match's
numbers beside these and the runs between; times vary with the machine's load):

| Pair | Distance (JND) | Tone | Colour | Skin colour | Banding | Chroma lost | Time |
|---|---|---|---|---|---|---|---|
| bars to a teal-orange copy | 1.3 → 0.9 | 1.2 → 0.7 | 0.6 → 0.5 | n/a | n/a | 0% | 6.9 s |
| bars to Tears of Steel | 17.1 → 8.2 | 15.3 → 6.9 | 9.6 → 5.0 | n/a | n/a | 15% | 10.0 s |
| NASA interview to Tears of Steel | 13.7 → 12.6 | 13.3 → 12.3 | 3.2 → 2.7 | 1.2 → 1.5 | 0% → 0% | 0% | 11.1 s |

The rows are from a run after #617, whose numbers are the same as staging's
before it: #617 keeps the fit for matching again and leaves the fit alone.
The bench matches each pair once, so its time is a first match. Matching
the same pair again at strength 0.5 took 1.4 s (the bars) and 1.6 s (the
interview), against 17.3 s and 10.3 s before
([COLOUR_MATCH.md §8](./COLOUR_MATCH.md#8-the-bars-hue-step-and-matching-again-617)).
