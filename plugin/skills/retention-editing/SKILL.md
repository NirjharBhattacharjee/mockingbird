---
name: retention-editing
description: Cut a video tight without making it feel chopped. Covers finding and removing pauses, false starts, retakes and filler, putting cuts on word boundaries, hiding jump cuts with punch-in zooms, and setting the pace for a short or a long-form video. Use when cutting clips for mockingbird's render, or when a video drags.
---

# Retention editing

Every cut is a small jolt of attention (an orienting response); pauses and
repeats are where viewers leave. But attention is limited. Fast cutting plus
dense or arousing content overloads it, and people remember less (Lang, "can
an edit be too much?"). So tighten until nothing drags, and stop there. A
punchy reaction can be cut harder than an explanation. See
[RESEARCH.md](../../docs/RESEARCH.md#attention-and-cutting).

## Tools

- `pauses` (mockingbird's tool) gives each pause in the sound as `start end
  length`, in seconds of the source: quieter than `noise` dB (default −35)
  for at least `shortest` seconds (default 0.25). In a noisy room, use −30.
  Then it gives the clips as JSON: everything between pauses of at
  least `minPause` seconds, keeping `margin` seconds into each pause. A
  stretch too short to stand alone is joined to the next, pause and all, so
  no word is lost. `from` and `to` keep it to one stretch. The pauses and
  clips come 100 pauses a call: join the clips across calls (call again with the
  `from` it gives), then `add` them to a project with `edit`, in one call.
- `transcribe` with `words: true` gives each word's start and end, 400 words
  a call. A longer stretch ends with the `from` to call again with.

Cut from both. Whisper's word times smear across silences (a word's end runs
into the pause after it), so pauses come from `pauses`, and the words tell
you what's being said where. In the project, `edit`'s `cut_words` does this for
you: it cuts words by quoting them, with each cut placed in the measured pause.

## Settings

| | Short | Long-form |
|---|---|---|
| Pauses cut | over 0.25–0.3 s | over 0.5 s |
| Margin kept | 0.1 s | 0.2 s (auto-editor's default) |
| Punch-ins | `zoom` 1.1–1.2 on every other jump cut | the same, for a talking head |
| A visual change | every few seconds (a cut, a zoom, a caption page, b-roll) | between face and screen, every 20–60 s or at each new point |

For a short: `pauses` with `path: talk.mp4, from: 120, to: 165, minPause: 0.3,
margin: 0.1`. For long-form, `minPause: 0.5, margin: 0.2`.

## What to cut

- **Dead air**: the pauses above.
- **False starts and retakes**: the speaker starts a sentence, stops, starts
  again. Keep the last full take.
- **Filler**: Whisper often leaves "um" and "uh" out of the text. A gap between
  two words that `pauses` doesn't call silence is usually one. Cut it if
  the clip either side is long enough to stand alone.
- **Repeats**: the same point made twice; keep the better one.
- **Wind-up**: "So, basically, what I wanted to say is". Start on the claim.

## Where to cut

- In: just before a word starts (its start minus 0.05–0.1 s), never inside a
  word.
- Out: just after a sentence's last word ends, plus the margin. Never on the
  first word of a new sentence, and never leaving a breath at the end.
- Clips shorter than about half a second feel like glitches; join them to a
  neighbour.

## Hiding jump cuts

Cutting a pause out of one continuous shot makes the head jump. Alternate
`zoom: 1` and `zoom: 1.15` on consecutive clips with the same `focus`, so each
cut reads as a deliberate punch-in. Save bigger zooms (1.4–1.6) for the one
line that matters most.

A clip's `moves` push in or across while it plays: a slow
push from `zoom` 1 to 1.15 over a long point keeps a still shot alive
without a cut. A `transition` is for a change of place or time, a
`fadeblack` between chapters; a cut inside one talk stays a cut.

## Check

Render, then count its cuts from your own clips: clips minus one, over the
render's length in minutes. `scenes` misses most jump cuts inside one
talking-head shot, so it undercounts an edit like this. Watch the result's first and last seconds and two cuts in the middle via
`frames`. If it feels breathless, put the 0.1 s back or keep a pause before
the key line.
