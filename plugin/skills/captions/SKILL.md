---
name: captions
description: Captions for a short or long-form video with mockingbird. Covers word-by-word captions drawn on a short with the spoken word highlighted, and an SRT file for a long YouTube video, with names spelled right and placed clear of faces and app buttons. Helps when a video is to have captions.
---

# Captions

Many people watch with the sound off, and a caption is also something moving
on screen every second. Always make them.

## Make them

For captions drawn on the picture, give the project `captions` with `edit`'s
`set` (`{}` for the defaults, or the fields below), and `render` makes them for
the cut as it is. For an SRT, to read, to upload or for `motion`, call
`captions` with the `project`: it's timed to the finished video. Outside
mockingbird's workspace, both tools also take a `path` and `clips`, the same
ones for each, and `render` takes that SRT.

| | Short | Long-form |
|---|---|---|
| `perCue` | 2–3 (1 for a fast, punchy style) | 8 |
| `lit` | on: the spoken word comes out yellow | off |
| `upper` | your choice; capitals read louder | off |
| Delivered as | drawn on the picture (the project's `captions`) | `<name>.srt` beside the video, to upload to YouTube |
| `y` | 0.65–0.7 under a face, 0.5 on a split's seam | if drawn: 0.85–0.9 |

## Fix them

- **Names**: check every name, product and jargon word against
  `dictionary_list`. Fix one with `edit`'s `fix_word`, which corrects this
  video everywhere: the captions, the SRT and the transcript. For a name that
  will come up again, offer `dictionary_add`, which changes every video after
  this one (`"bhattacharyaji => Bhattacharjee"`).

The rest is for an SRT you pass on yourself, to `motion` or to `render` as
`captions` with the project:

- **Marks**: with `lit`, each word after a cue's first carries its start,
  `so <00:00:00,320>this`, and render lights each word as it's said. Fixing
  a word, keep its `<time>`. To light one word for the whole cue instead,
  drop the cue's times and write that word `*like this*`. Keep each cue's
  marks paired.
- **Keywords**: write a word `**like this**` and render draws it in the
  style's `keyword` colour, 15% bigger. One or two a short, not every line.
- Only change the text lines, never the numbers or the `-->` times.

## Style them

`style` in a project's `captions` (`render`'s `captionStyle`) picks the look:
`classic` (the default), `subtitle`
for long-form (restrained, about 42 characters a line), `creator` (heavy
capitals, the spoken word popping) or `pill`. Fields go on top of a preset,
and `{ look: "<style id>" }` takes an approved motion look's font and accent.
Chinese, Japanese and Thai captions come out a dozen characters a cue with no
spaces; Arabic and Hebrew read right to left.

## Place them

- Not over the face: look at `frames` across the clip, and move `y`
  up or down so the captions sit below the chin or on the seam of a split.
- Not over what the video is about: in a screen recording, keep them off the
  part of the screen being discussed.
- Inside the safe area: platforms cover roughly the bottom fifth of a short
  with their own caption and buttons, and a strip down the right with icons.
  Don't go below `y` 0.75 in a short.
- The same place for the whole video. Moving captions read as a mistake.

## When they can't be drawn

If mockingbird can't draw captions on this Mac, `render` says so and saves
them as a subtitle track plus an `.srt` beside the video. Tell the user; an
editor such as CapCut can burn them in.
