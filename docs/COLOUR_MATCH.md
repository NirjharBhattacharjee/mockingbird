# The reference match, global first

Before #574, `color_match` with a reference copied the reference's whole
colour cloud onto the clip ([COLOUR.md §8](./COLOUR.md#8-reference-match)).
On pairs that share content that works. On a NASA interview (a blue flight
suit on a near-black backdrop) matched to a warm Tears of Steel interior
with no saturated blue, it stretched the backdrop into rings and turned the
suit grey, while the distance to the reference fell from 13.7 to 1.4 JNDs.
The number said the match was good and the picture said it wasn't.

The match now runs as a global match, by region where it helps, then the
old colour transfer as a residual, after color-grade-ai's `match_grade.py`
(MIT, see [NOTICE.md](../NOTICE.md)).

Reimplement from the papers and copy no code: color-matcher is GPL-3.0 and
Neural Preset's code is CC BY-NC-SA.

## 1. A global match in a closed loop

`globalMatch` in `packages/grade/src/match-global.ts` moves a few numbers
toward the reference's, in a closed loop (`fitStages` in `solve.ts`). In
this order:

| Stage | Setting | Aim |
|---|---|---|
| black point | `liftM` | toward the reference's 5th luma percentile: down freely, up by a third of the gap and at most 0.02 (`match_grade.py`'s black target), and not up at all when dark pixels (luma under 0.1) are most of the clip. A film frame with few true blacks has a high 5th percentile, and lifting a dark backdrop to it makes haze |
| median | `gammaM` | the reference's median luma, through a gamma, so black and white stay |
| white balance | `gainR`, `gainB` | the reference's channel means against green, read on the pixels that carry the light (not skin, not vivid, not black, not clipped) |
| colourfulness | `saturation` | the reference's colourfulness |
| zone colour | `shadowA`/`B`, `midA`/`B`, `highA`/`B` | the reference's background colour (not skin, not vivid) in shadows, midtones and highlights, each zone weighted as the colour wheels weight it (section 2) |
| skin | `hueHue` | the reference's skin hue, when both have skin, read on the pixels that were skin before the grade |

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

## 2. By region

The global numbers move a backdrop and a face by the same amounts.
`match-region.ts` reads the picture in three regions, decided once per
pixel on the clip before the grade (`regionsOf`) and followed through
every try, since a graded face can leave skin's range and a warmed
backdrop can enter it:

| Region | Pixels | What the match does with it |
|---|---|---|
| skin | `isSkinRgb` | the skin stage reads its hue here, so the face is matched to the film's skin, not to whatever reads as skin after the grade |
| a vivid object | OkLCh chroma over 0.1 (a blue flight suit, a red bar) | nothing of its own: it keeps the clip's colour, and the chroma check above guards it |
| background | everything else | its mean Oklab a and b in shadows, midtones and highlights, weighted as the grade's colour wheels weight lightness, `(1−L)²`, `2L(1−L)` and `L²` |

The zone colour stage moves each wheel by the zone's a and b gap to the
reference, when both have more than 1% of their background in that zone.
The distance gains a term for it: each zone's a/b gap counts 4, scaled
down when either picture has under 10% of its background in the zone, so
a zone that's nearly empty doesn't pull. Skin's a/b gap (chroma and hue,
on the pixels that were skin before the grade, as the bench reads it)
counts 12, scaled down under 6% of skin (`SKIN_FULL`). At 4 the
interview's face still drifted from the film's skin.

The wheels leave skin out (`spared`): a colour as read gets the grade
without them by how skin-like it is (`skinWeight`, `isSkinRgb`'s ellipse
and luma range with soft edges). They're fitted to the background, so on a
talking head they'd otherwise tint the face with the backdrop's colour. A
match is baked to a LUT, so this needs no new setting; in `editable` mode
the part the plain wheels can't say goes to the residual LUT.

After the fit the wheels are checked once more: they stay only if the
plain sliced distance (`compare`) is closer with them and skin's a/b gap
is no wider. The grade they're weighed against is fitted again without
them, so skin's curve, fitted after the wheels, is fitted to the picture
it will be applied to. Otherwise they're dropped, and `notes` says so. They're
dropped on the bars, where they bring nothing. On the interview they're
kept now. Before they left skin out, warming the backdrop turned the face
orange (skin 1.5 to 2.5 JND) and they were dropped.

Tried and left out, because the bench got worse or the stage was never kept:
skin chroma (`hueSat`) and skin lightness (`hueLuma`). The lightness stage
also failed the test "a film with no blue keeps the blue suit".

## 3. The colour transfer as a residual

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

## 4. Log against Rec.709

When the reference reads as log and the clip as Rec.709, or the other way
round (`footage.ts`, #577), the two differ by a conversion, not a grade.
Tone isn't matched then: only the white balance and skin are, and `notes`
says to set the clip's `input` (or use a Rec.709 reference) and match again.
Footage that can't be told apart is matched as it reads, with a note.

## 5. The causes #574 listed

| Cause | What happened |
|---|---|
| The tone's slope cap of 6 against `match_grade.py`'s 2 | Kept at 6: at 2 the ground-truth test "a curve, saturation and wheels together" missed (1.54 JNDs, needs under 1). The banding check now decides how much stretch the clip can take |
| The clip read as 8-bit 4:2:0 | Fixed. The clip's frames went through `graded()`, which ends in `yuv420p`, before the match read them, so the fitted LUT learned 8-bit steps. `matchFiles` now asks `graded()` for 16-bit RGB (`rgb: true`), as the reference is read |
| Monge-Kantorovich removing colours the reference lacks | Unchanged in the transfer, which still does it. The chroma check keeps it out of the result |

`banding` also misread a gradient's thin dark tail. It compared each level
with the seven round it, but cut that window at the 1st percentile, so the
last level before the tail was measured against the tail alone and read as
starved. A grade with any hue curve (baked as a 65³ LUT) moved that edge
enough to read as 6% banding on the interview, with no gap in the
histogram, and the transfer was refused on the bars for the same reason.
The window now runs over the whole 8-bit range.

## 6. Results

`bun run bench:colour`. "Tone" and "Colour" split the distance into
lightness and a/b; "Skin colour" is the mean skin's a/b gap to the
reference's, before and after the grade, read on the same pixels
([COLOUR_BENCH.md](./COLOUR_BENCH.md)). Before #574, after the global match
(#605), and now. The bars' rows are the same with skin counted: they have
no skin. The machine was loaded while the first rows ran, so the times
vary by several seconds between runs; on the last row's run the version
that kept the wheels took 10.7 s on the interview:

| Pair | Run | Distance (JND) | Tone | Colour | Skin colour | Banding | Chroma lost | Time |
|---|---|---|---|---|---|---|---|---|
| bars to a teal-orange copy | before #574 | 1.3 → 0.7 | | | n/a | n/a | 0% | 7.4 s |
| | global (#605) | 1.3 → 0.9 | 1.2 → 0.7 | 0.6 → 0.5 | n/a | n/a | 0% | 10.9 s |
| | by region | 1.3 → 0.9 | 1.2 → 0.7 | 0.6 → 0.5 | n/a | n/a | 0% | 14.0 s |
| bars to Tears of Steel | before #574 | 17.1 → 2.6 | | | n/a | n/a | 100% | 7.5 s |
| | global (#605) | 17.1 → 10.2 | 15.3 → 9.2 | 9.6 → 5.1 | n/a | n/a | 15% | 22.3 s |
| | by region | 17.1 → 8.2 | 15.3 → 6.9 | 9.6 → 5.0 | n/a | n/a | 15% | 25.0 s |
| NASA interview to Tears of Steel | before #574 | 13.7 → 1.4 | | | | 0% → 50% | 100% | 8.1 s |
| | global (#605) | 13.7 → 12.6 | 13.3 → 12.3 | 3.2 → 2.7 | 1.2 → 1.5 | 0% → 0% | 0% | 19.1 s |
| | by region, wheels kept | 13.7 → 12.5 | 13.3 → 12.3 | 3.2 → 2.1 | 1.2 → 2.5 | 0% → 0% | 0% | 25.4 s |
| | by region, skin counted | 13.7 → 12.6 | 13.3 → 12.3 | 3.2 → 2.7 | 1.2 → 1.5 | 0% → 0% | 0% | 10.9 s |
| | wheels spare skin | 13.7 → 12.5 | 13.3 → 12.3 | 3.2 → 2.1 | 1.2 → 1.5 | 0% → 0% | 0% | 11.0 s |

The distances are worse than before #574, on purpose. Those were bought by
greying every vivid colour and stretching the backdrop. The bars' gain
(10.2 to 8.2) is the `banding` fix in section 5 letting the transfer in;
the wheels are dropped on the bars. On the interview the wheels cut the
background's colour gap by a fifth (2.7 to 2.1). Tinting every pixel, they
took the face from 1.5 to 2.5 JND off the film's skin, so with skin counted
they were dropped. Sparing skin, they keep the 2.1 and the face stays at 1.5. The tone stays where the
global match left it: the black point doesn't lift (the backdrop is most of
the frame), and gamma stops at 1.08, as more would band the backdrop. The
face's hue moves toward the film's (tested in `match-global.test.ts`). A
match is slower than before #574: the loop grades the clip's pixels for
each try, and the transfer is checked at up to four strengths. Nothing in
that fit depends on the strength, so the engine keeps the last four fits in
memory (`fitted` in `match.ts`, #617), and Match at another strength skips
the fit (section 8).

Reference, the clip, the match by region with the wheels left out (#616)
and with them sparing skin:

![A NASA interview matched to Tears of Steel](assets/colour/match-nasa.png)
![The colour-bars fixture matched to Tears of Steel](assets/colour/match-fixture.png)

Film frames: *Tears of Steel*, (CC) Blender Foundation | mango.blender.org,
CC-BY 3.0. Interview: NASA, public domain ([NOTICE.md](../NOTICE.md#pictures-in-the-docs)).

The interview's backdrop goes from near-black to a dark olive-amber with
no rings, close to the film's shadows; with the wheels left out (#616) it
was a dark warm grey. The suit stays blue and the face stays close to its
own colour, a little warmer, the same with the wheels as without. It
still doesn't read as the film: the film's look is a lit, mid-toned set in
olive and amber, and a talking head on a black backdrop has no mid-tones
to carry it. With the wheels tinting every pixel, the backdrop went dark
brown and the face orange-gold. An earlier version lifted black to
the film's 5th percentile and turned the backdrop into an olive haze,
which looked worse. The bars keep their colours, muted, warmer and
darker, with the cyan pulled toward teal. Where the ramp turns from cyan
to blue it looks like a step. The turn is the source's own: the ramp's
hue moves 13° to 14° a source pixel there and about 5° elsewhere, and
the grade darkens the blue side. The match adds no break (section 8).
Colour bars can't look like that film without losing their colours, and
the match doesn't pay that price.

## 7. Left for later

- The face's chroma. Skin's a/b gap now counts, but a skin chroma stage
  (`hueSat`) was tried and never kept by the loop.
- Tone on a dark clip against a lit reference is bound by the content. The
  backdrop can't take the film's median without banding or haze.

## 8. The bars' hue step, and matching again (#617)

The bars' step was put down to the colour transfer, which the banding check
lets through because it reads only luma. Measured, the transfer doesn't
make it:

- Each of the clip's coloured pixels (Oklab chroma over 0.04) was turned
  2° either way round the hue circle and graded. On the bars, the turn's
  a/b distance grows at most 1.16 times, with the global match alone and
  with the transfer at 100%, 75%, 50% or 25%. Read as a hue angle it grows
  at most 1.86 times. A break would be many times.
- On neighbouring pixels of the rendered bars, the hue turns in the same
  proportion to the source's with the transfer at 25%, which the match
  keeps, as with the global match alone (99th percentile 3.54 and 3.57,
  the tail coming from 4:2:0 chroma at the bars' edges).

So no hue check was added: it would never fire on the case it was meant
for, and one tuned on synthetic frames alone would refuse good matches on
a guess. The one case where the measure did show something is the
interview's mix of the transfer at 50% and 25%. The mix takes the blue suit
near grey, and over half its coloured pixels turn three or more times as
fast in hue angle. Banding refuses those strengths first.

Reading the pictures is a small part of a match. On the bench pairs the
frames took 0.1 to 0.5 s and the fit 16 to 17 s. The strength only scales
the fitted settings and sets the LUT's mix, so the fit and its notes,
checks, residual and `before` are kept, by a hash of both pictures' pixels
and every option but the strength. `after` is measured again each time.
