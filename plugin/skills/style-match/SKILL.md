---
name: style-match
description: Measure a video that already did well (its cuts per minute, seconds per shot, loudness, speaking pace, caption style, colour) and set an edit to match it. Use when the user gives a reference video or says "make it like this", or to compare a render against a target.
---

# Style match

Measure, don't guess. A reference video that worked in the user's niche is a
better target than any general rule, as long as the numbers stay sensible for
the content. A calm explanation shouldn't copy a reaction channel's pace.

Only measure. Never copy the reference's footage, music, graphics or script.

## Measure

With mockingbird's tools:

- `measure` on the reference gives its size, length, integrated loudness and
  true peak.
- `scenes` on it gives when each cut happens and the pace. Cuts per minute
  is their count over the length in minutes, and seconds per shot is the
  length over the cuts plus one. It finds changes of shot, not jump cuts
  within one shot, and a punch-in on the same shot often doesn't count as a
  cut, so look at the stills too.

Then with mockingbird:

- **Speaking pace**: `transcribe` the reference. Its first line gives the
  words and words a minute over the stretch heard, pauses included. Lecturers in the edX study averaged 156, and the fastest held
  viewers longest, likely because speed went with enthusiasm.
- **Look**: `frames` every 1–2 s over the first 15 s and two other stretches.
  Note words per caption, case, colour of the spoken word, caption height,
  title use, how often b-roll appears, whether there's music.
- **Hook**: what happens in its first 3 s (short) or 30 s (long-form).
- **Colour**: `scopes` on it with `detail: true`, over the whole video and
  over two or three shots. Note mean luma, the 5th to 95th percentile spread
  (its contrast), saturation, where skin sits, and the tint of its blacks
  and whites.

## Match

| Reference shows | Set |
|---|---|
| Seconds per shot | how hard to cut pauses, and zoom on every jump cut or every other one (**retention-editing**) |
| Words per caption, case | `captions`' `perCue` and `upper` |
| Caption height | `captions.y` |
| B-roll every N seconds | `inserts` spacing (only where the speech supports it) |
| Loudness | nothing: mockingbird renders at −14 LUFS, what the platforms play at, unless the project sets `loudness` |
| Colour | `color_match` with the reference as `reference` and each clip as `clip`: it fits the clip's `grade` to the reference's look, content aside (**color-grade**, "Match a reference"). Send its `effect` with `edit`, then check with `scopes` and `reference` set, and look at a frame beside the reference: the distance only compares two tries on the same clip. For a reference that is only numbers, grade the clip on its own first (`color_grade`), then move `exposure`, `curve` and `saturation` to land within about 0.05 of its mean luma and spread and 0.03 of its saturation |

Render, run `measure`, `scenes` and `scopes` (with `reference` set to the
reference video) on your render, and compare. Within about 20% on
seconds per shot is close enough; the content decides the rest.
