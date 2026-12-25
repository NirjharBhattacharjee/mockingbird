# The reference match

How `color_match` gives a clip a reference's look, why it stops where it does,
what was tried and dropped, and what the bench says.
[COLOUR.md §8](./COLOUR.md#8-reference-match) has the maths of the colour
transfer. The code is `packages/grade/src/match.ts`.

## 1. The order

A few global numbers come first (`match-global.ts`), in a closed loop
(`solve.ts`) ported from color-grade-ai (MIT, [NOTICE.md](../NOTICE.md)):

1. **Black point** (`liftM`), toward the reference's darkest tones. It goes up by
   at most 0.02, and not at all when most of the clip is dark: lifting a dark
   backdrop to a film's blacks makes haze.
2. **Median** (`gammaM`), through a gamma, so black and white stay.
3. **White balance** (`gainR`, `gainB`), read on pixels that aren't skin, vivid,
   black or clipped.
4. **Colourfulness** (`saturation`).
5. **Zone colour** (the three wheels), by region: section 2.
6. **Skin** (`hueHue`), toward the reference's skin hue.

Each stage is tried at 0.1 to 1.5 times its fit, and a try is kept only if the
distance falls. One that bands the clip's dark pixels is refused (`banding`, read
on up to 40,000 of them). If the whole chain greys more than 5% of the vivid
pixels, it's fitted again with each try held to that.

Then the colour transfer runs on what's left, and its LUT is mixed in at 100%,
75%, 50% or 25%: the first that brings the clip closer without banding it or
greying its vivid colours. If none does, only the global match is kept, and
`notes` says so.

When one of the two reads as log and the other as Rec.709, they differ by a
conversion, not a grade. Then only the white balance and skin are matched, and
`notes` says to set the clip's `input` and match again.

The strength only scales the fitted settings and the LUT's mix, so the engine
keeps the last four fits, and matching again at another strength takes under 2 s
(#617).

## 2. By region

The global numbers move a backdrop and a face by the same amounts. So each pixel
is skin, a vivid object or background (`match-region.ts`). That's decided once,
on the clip before the grade, since a graded face can leave skin's range and a
warmed backdrop can enter it.

- **Skin** is matched to the film's skin.
- **A vivid object** (a blue suit) keeps the clip's colour.
- **The background** gets the film's background colour in shadows, midtones and
  highlights, through the wheels. The wheels leave skin out. They're dropped if
  the distance isn't smaller with them or the face is further off, and `notes`
  says so.

## 3. A lower distance isn't better

Before #574 the match copied the reference's whole colour cloud. On the NASA
interview matched to Tears of Steel, the distance fell from 13.7 to 1.4. Half
the dark backdrop was banded into rings and every vivid colour had gone grey:
the blue suit too. The number said the match was good and the picture said it
wasn't.

So the match pays for a smaller distance only while banding and lost colour stay
low, and its distances are higher than they were. A distance compares two tries
on the same clip. It's no pass mark: good matches between different scenes have
ended 6.7 and 10.6 apart. Look at the picture.

## 4. Tried and dropped

| Tried | What happened |
|---|---|
| The median of the shots as the reference's grade | It moved the clip away from a film whose shots are graded alike. Each shot's content leaves its mark on it (`plan` in `transfer.ts`) |
| A tone slope cap of 2, as color-grade-ai has | It missed a known grade by 1.54 JNDs, where the test needs under 1. The cap is 6, and the banding check says how much stretch a clip can take |
| Skin's chroma (`hueSat`) and lightness (`hueLuma`) as stages | The loop never kept the first, and the second made a blue suit fail its test |
| Wheels fitted on every pixel | They turned the face orange, 1.5 to 2.5 JNDs off the film's skin |
| A skin weight of 4 | The face still drifted. It's 12 |
| The full 3D transfer (Pitié's iterative one) | Not built. It takes the reference's content with the look, and needs a spatial repair step a LUT can't hold |
| A check for hue breaks | Measured and not added. The step on the bars is the source's own, and the match makes it no worse, so the check would never fire on the case it was for |
| A learned model | None built. The ones found can't ship under their licence, do another job, or give a different result each run |

A model that finds people or sky could help match region to region. It would have
to be optional, like the person matte: everything works without one.

Reimplement from the papers and copy no code. hahne/color-matcher is GPL-3.0 and
Neural Preset's code is CC BY-NC-SA.

## 5. Results

`bun run bench:colour` (`bench/colour.ts`, after color-grade-ai's
`eval_scenes.py`) matches each pair as `color_match` does and renders the clip
through the grade it gets. Measured on 25 December 2026, before → after:

| Pair | Distance (JND) | Tone | Colour | Skin colour | Banding | Chroma lost |
|---|---|---|---|---|---|---|
| bars to a teal-orange copy | 1.3 → 0.9 | 1.2 → 0.7 | 0.6 → 0.5 | n/a | n/a | 0% |
| bars to Tears of Steel | 17.1 → 8.2 | 15.3 → 6.9 | 9.6 → 5.0 | n/a | n/a | 15% |
| NASA interview to Tears of Steel | 13.7 → 12.5 | 13.3 → 12.3 | 3.2 → 2.1 | 1.2 → 1.5 | 0% → 0% | 0% |

- **Distance** is `compare`'s sliced one in Oklab, in JNDs of 0.02. **Tone** is the
  same on lightness alone, and **Colour** on a and b alone.
- **Skin colour** is how far the clip's mean skin is from the reference's on a and
  b, read on the pixels that were skin before the grade. It's n/a when either has
  too little skin.
- **Banding** is the share of starved levels in the clip's dark, smooth areas,
  read on 8-bit luma. A level is starved when it holds under a quarter of the mean
  of the seven round it. A grade that stretches a gradient by a slope `s` starves
  about `1 − 1/s` of them, and the steps left show as rings. It's n/a on flat
  colours.
- **Chroma lost** is the share of vivid pixels (OkLCh chroma over 0.1) that lost
  more than half their chroma. At 100% every vivid colour has gone grey.

A match took 7 to 11 s here on a quiet Apple Silicon Mac.

The reference, the clip, the match with the wheels left out (#616) and the match
with them sparing skin, as it is now:

![A NASA interview matched to Tears of Steel](assets/colour/match-nasa.png)
![The colour-bars fixture matched to Tears of Steel](assets/colour/match-fixture.png)

Film frames: *Tears of Steel*, (CC) Blender Foundation | mango.blender.org,
CC-BY 3.0. Interview: NASA, public domain ([NOTICE.md](../NOTICE.md#pictures-in-the-docs)).

The footage isn't in the repo. The bench reads it from
`MOCKINGBIRD_BENCH_COLOUR`, or `~/.cache/mockingbird-bench/colour`, and says which
pairs it skips for want of a file. To fetch it:

```sh
mkdir -p ~/.cache/mockingbird-bench/colour && cd ~/.cache/mockingbird-bench/colour
# Tears of Steel, Blender Foundation, CC-BY 3.0 (mango.blender.org)
curl -L -o tos-720p.mov https://download.blender.org/demo/movies/ToS/tears_of_steel_720p.mov
# NASA Astronaut Candidate Adam Fuhrmann Resource Reel (jsc2025m000162), public domain
curl -L -o nasa-fuhrmann.webm "https://upload.wikimedia.org/wikipedia/commons/f/f5/NASA_Astronaut_Candidate_Adam_Fuhrmann_Resource_Reel_%28jsc2025m000162%29.webm"
```

The film is matched on 172 to 182 s and the interview on 30 to 40 s.

## 6. Limits

- A clip on a black background has no mid-tones to carry a lit film's look. The
  interview's backdrop goes a dark olive and the suit stays blue, but it still
  doesn't read as the film.
- Colour bars can't look like that film without losing their colours, and the
  match doesn't pay that price.
- The face's chroma isn't matched, only its hue.

## 7. The papers behind the code

- Oklab: [Ottosson, 2020](https://bottosson.github.io/posts/oklab/). The JND of
  0.02 is [CSS Color 4](https://www.w3.org/TR/css-color-4/)'s.
- The transfer: Pitié and Kokaram, The linear Monge-Kantorovitch linear colour
  mapping, CVMP 2007.
- The refinement: [Chizat et al., 2018](https://arxiv.org/abs/1607.05816),
  unbalanced optimal transport.
- The LUT: Garcia and Gupta, Lattice regression, NIPS 2009.
- The distance: [Rabin et al., 2011](https://doi.org/10.1007/978-3-642-24785-9_37)
  and [Bonneel et al., 2015](https://doi.org/10.1007/s10851-014-0506-3), sliced
  Wasserstein. Paired pixels use CIEDE2000
  ([Sharma et al., 2005](https://doi.org/10.1002/col.20070)).
- Colourfulness: Hasler and Süsstrunk, 2003.
