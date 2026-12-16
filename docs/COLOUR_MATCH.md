# The reference match, global first

Before #574, `color_match` with a reference copied the reference's whole
colour cloud onto the clip ([COLOUR.md §8](./COLOUR.md#8-reference-match)).
On pairs that share content that works. On a NASA interview (a blue flight
suit on a near-black backdrop) matched to a warm Tears of Steel interior
with no saturated blue, it stretched the backdrop into rings and turned the
suit grey, while the distance to the reference fell from 13.7 to 1.4 JNDs.
The number said the match was good and the picture said it wasn't.

The match now runs in two steps, after color-grade-ai's `match_grade.py`
(MIT, see [NOTICE.md](../NOTICE.md)).

## 1. A global match in a closed loop

`globalMatch` in `packages/grade/src/match-global.ts` moves a few numbers
toward the reference's, with auto-balance's loop (`fitStages` in
`balance.ts`, [COLOUR_BALANCE.md](./COLOUR_BALANCE.md)). In this order:

| Stage | Setting | Aim |
|---|---|---|
| black point | `liftM` | toward the reference's 5th luma percentile: down freely, up by a third of the gap and at most 0.02 (`match_grade.py`'s black target), and not up at all when dark pixels (luma under 0.1) are most of the clip. A film frame with few true blacks has a high 5th percentile, and lifting a dark backdrop to it makes haze |
| median | `gammaM` | the reference's median luma, through a gamma, so black and white stay |
| white balance | `gainR`, `gainB` | the reference's channel means against green, read on the pixels that carry the light (not skin, not vivid, not black, not clipped) |
| colourfulness | `saturation` | the reference's colourfulness |
| skin | `hueHue` | the reference's skin hue, when both have skin |

Each stage is tried at 0.1 to 1.5 times its fit and a try is kept only if
the distance falls. The distance is `match_grade.py`'s, except that the
channel means are compared at the reference's level, so they count the
cast and not the brightness (the median and percentiles count that).
Otherwise a dark clip's means all sit under the film's and a gain that
fixes its cast reads as further away. Channel means count 2 each, the median 1.2, the 5th and 95th percentiles 0.8, their
spread 0.6, colourfulness 5.1 (0.02 on its 0-255 scale) and skin's hue
half a unit per 30°.

A try is also refused when it bands the clip's dark pixels: up to 20,000
of them (luma under 0.3), put back on 8-bit video's 219 steps, then graded
and read with `banding` ([COLOUR_BENCH.md](./COLOUR_BENCH.md)). The limit is
0.2, about a slope of 1.25, or the clip's own banding plus 0.05 if that's
higher. Greying is judged on the whole chain: a warmer white balance greys
a blue suit and the colourfulness stage gives it back. Only if the chain
greys more than 5% of the vivid pixels (`chromaLost`) is the fit run again
with each try held to that.

## 2. The colour transfer as a residual

Then the old pipeline (estimate, closed-form transfer, refine, lattice)
runs on the clip, and its LUT is mixed in over the global match at 100%,
75%, 50% or 25%, the first that:

- brings the clip closer to the reference than the global match alone,
- leaves the dark gradients' banding at 0.2 or under (or within 0.05 of the
  global match's), and
- greys at most 5% more of the vivid pixels than the global match does.

At 100% the result is the old match exactly. Below that the mix is fitted
as one 33³ LUT, with skin held as before. If no strength passes, only the
global match is kept. `notes` in the result says which, and why.

## 3. Log against Rec.709

When the reference reads as log and the clip as Rec.709, or the other way
round (`footage.ts`, #577), the two differ by a conversion, not a grade.
Tone isn't matched then: only the white balance and skin are, and `notes`
says to set the clip's `input` (or use a Rec.709 reference) and match again.
Footage that can't be told apart is matched as it reads, with a note.

## 4. The causes #574 listed

| Cause | What happened |
|---|---|
| The tone's slope cap of 6 against `match_grade.py`'s 2 | Kept at 6: at 2 the ground-truth test "a curve, saturation and wheels together" missed (1.54 JNDs, needs under 1). The banding check now decides how much stretch the clip can take |
| The clip read as 8-bit 4:2:0 | Fixed. The clip's frames went through `graded()`, which ends in `yuv420p`, before the match read them, so the fitted LUT learned 8-bit steps. `matchFiles` now asks `graded()` for 16-bit RGB (`rgb: true`), as the reference is read |
| Monge-Kantorovich removing colours the reference lacks | Unchanged in the transfer, which still does it. The chroma check keeps it out of the result |

## 5. Results

`bun run bench:colour`, before and after #574:

| Pair | Distance (JND) | Banding | Chroma lost | Time |
|---|---|---|---|---|
| bars to a teal-orange copy | 1.3 → 0.7, now 0.9 | n/a | 0%, now 0% | 7.4 s, now 8.9 s |
| bars to Tears of Steel | 17.1 → 2.6, now 10.2 | n/a | 100%, now 15% | 7.5 s, now 11.2 s |
| NASA interview to Tears of Steel | 13.7 → 1.4, now 12.6 | 0% → 50%, now 0% | 100%, now 0% | 8.1 s, now 7.4 s |

The distances are worse, on purpose. The old ones were bought by greying
every vivid colour and stretching the backdrop. On both Tears of Steel
pairs the transfer banded the dark gradients at every strength, so it was
left out. On the interview the black point doesn't lift (the backdrop is
most of the frame), and the global match sets gamma to 1.09 (more would
band the backdrop), gains of 1.06 red and 0.79 blue, and saturation 1.41.
A match is slower: the loop grades the clip's pixels for each try, and
the transfer is checked at up to four strengths.

Reference, before, after:

![A NASA interview matched to Tears of Steel](assets/colour/match-nasa.png)
![The colour-bars fixture matched to Tears of Steel](assets/colour/match-fixture.png)

The interview's backdrop stays near-black with no rings, the suit stays
blue, and the face is a little warmer. It barely moves toward the film: a
dark talking head can't take the film's brighter median without banding
its backdrop, and the film's warmth sits in a lit set the interview
doesn't have. An earlier version lifted black to the film's 5th
percentile (6.9 JNDs) and turned the backdrop into an olive haze, which
looked worse. The bars keep their colours,
a little muted, warmer and darker. Colour bars can't look like that film
without losing the colours, and the match no longer pays that price.

The global match is blind to content: it moves a backdrop and a face by the
same numbers. Matching by region (skin to skin, background to background)
is the next step if a pair like this needs to land closer.

## 6. Left for later

- The match LUT is saved to the library on every match. The workspace's
  still needs it on disk before the user keeps the grade, and the name is a
  hash of the LUT (not of `strength`), so the slider adds no files. Pruning
  unused ones needs a scan of every project's grades.
- A narrow source's finishing (grain, glow) is sized for 1.5 times the
  still's width, not the source's. The fix needs the source's width probed
  before `stillGrade`.
- `scopes` with `grade` runs the grade before squaring a non-square
  picture, where `render` squares first. Only the finishing's spatial
  effects differ, on anamorphic footage.
