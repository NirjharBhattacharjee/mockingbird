# evals

Checks on what mockingbird makes. Development only: nothing in `apps/` or
`packages/` imports this folder, and nothing here calls the network or an AI
model. Speech is heard by the same local Whisper the engine uses.

Topic numbers are chapters of Chip Huyen's *AI Engineering* (AIE).

## `eval:output`: a finished render

```sh
bun run eval:output <video> [--project <project.json>] [--kind short|long|demo] [--said <text file>]
```

It prints one line per check: `pass`, `fail`, `skipped` (not measurable
here, with the reason) or `report` (measured, no bar to judge it by), then
the number it measured. It exits 1 if any check fails, so `grep ^fail` lists
what to fix.

`--kind` defaults to `short` for a portrait video and `long` otherwise.

Every bar is the reviewer's (`plugin/agents/reviewer.md`). Change a bar
there first, then here.

| Check | Pass | How | AIE |
|---|---|---|---|
| streams | picture and sound; a demo with no sound is a `report`, since only its brief says whether it should be silent | `probe` | 3.3 |
| size, length | a short is 1080x1920 and 15 to 180 s; long-form and demos are skipped (the reviewer checks them against the source or brief) | `probe` | 3.3 |
| loudness | -14 LUFS ±1, true peak at or below -1 dBTP, sample peak below full scale | `audioStats` (ebur128) | 3.3 |
| music under voice | the sound between phrases 18 dB or more under the voice; skipped with no speech or no VAD model | `audioStats` (Silero VAD) | 3.3 |
| black frames | none, however short | ffmpeg `blackdetect=d=0` | 3.3 |
| freezes | in a short, none of 0.5 s or more; in a demo each is a `report` (it fails unless the shot ledger explains it); skipped in long-form | ffmpeg `freezedetect=n=-60dB:d=0.5` | 3.3 |
| cuts in pauses | with `--project`: every clip's `from` and `to` (its sound's, with a J or L cut) within 0.1 s of a pause in its source, so no cut lands mid-word. A source's own start and end aren't cuts and aren't counted | `findPauses` over 2 s around each edge, 0.1 s or longer under -35 dB | 3.3 |
| words | with `--said`: word error rate of the render's speech against the text, edits and words summed over the whole text | `transcribe`, then `wordDiff` | 3.4 |

It runs in a temporary `MOCKINGBIRD_HOME` that holds only a link to the
models folder, so it never opens the real `~/.mockingbird/data.db` or its
caches. So `--said` uses neither the saved Whisper model nor the dictionary:
set `MOCKINGBIRD_ASR_MODEL` to pick the model. The `words` line names the
model and anything transcribe warned about.

### Limits

- The cut check finds pauses by level. A source with music under the speech
  has no pause under -35 dB, so every edge there fails.
- Whisper's word times run up to 0.6 s off, which is why the cut check
  reads the sound itself rather than the transcript.
- The word error rate has no bar in the reviewer's list, so it's a `report`.
  Whisper's own mistakes count against the render (on names, mostly).
- Any black frame fails, even a deliberate one: an ink flash at a chapter
  card fails the same as a dropped frame.

## Is a grade right, and is it good?

`grade-checks.ts` scores one graded picture against the same picture
before the grade, twice: *correct* (nothing newly clipped or crushed,
exposure, skin, no tint in the blacks or whites, the scene's light and
colour kept) and *good* (contrast, blacks, highlights, density, skin that
stands apart). `bun run bench:grade` runs it on 42 shots of a real film, and
fails unless the film's colourist passes and every planted bad grade
doesn't. The bars, the numbers and what the checks can't see are in
[COLOUR_FILM.md](../docs/COLOUR_FILM.md).

## Tests

- `grade-checks.test.ts`: planted bad grades on a made-up picture, one for
  each check. Runs in CI.

- `checks.test.ts`: the parsers and verdicts, no ffmpeg. Runs in CI.
- `output.integration.test.ts`: plants faults in a synthetic short made with
  ffmpeg from `bench/fixtures/hello.wav` (a black second, 5 s of the sound
  6 dB too loud, a cut mid-word) and checks each fails its own check and
  nothing else. Needs ffmpeg, Whisper and the VAD model:
  `bun run test:integration`.
