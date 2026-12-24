# evals

Checks on what mockingbird makes. Development only: nothing in `apps/` or
`packages/` imports this folder, and nothing here calls an AI model. Speech
is heard by the same local Whisper the engine uses. Only `eval:blind` uses
the network: it fetches openly licensed clips when you run it.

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

## `eval:blind`: which grade would you pick?

The checks can pass a grade nobody would choose. So this shows a judge the
same still graded several ways, shuffled and lettered, and asks for the
order they'd deliver them in.

```sh
bun run eval:blind sheets <folder> [--test unseen-4] [--versions "camera apple natural warm old=<commit>"] [--limit n]
bun run eval:blind score <folder> [--us natural] [--keep <test>]
bun run eval:blind score
```

`sheets` takes three seconds of each video at 30% and 65% of its length,
grades them, and writes one sheet a clip, a brief for every 25 sheets
(`judge-1.md`) and the key to the letters. Give each brief to a judge who
hasn't seen the key: a person, or an agent that can look at pictures. They
write `answers-1.json` beside it. `score` turns the answers into the share
of stills on which one version beats each other one, its average place, and
how often it was good enough to deliver. The ranges are 95%, over videos
rather than stills, since two stills of one video aren't two opinions.
`--keep` adds the answers to `blind/results.tsv`, and `score` with no folder
counts those again.

A version is `camera` (nothing done), `apple` (Apple's auto-enhance, on a
Mac), a film of `color_grade` (`natural`, `warm`, `moody`, `crisp`), run on a
whole project as an agent would, or `name=<commit>`, the grade that commit's
own code makes.

| File | What |
|---|---|
| `blind/videos-unseen.tsv` | videos used for one test each and never to tune with |
| `blind/videos-tuned.tsv` | the ones the engine was tuned on: a score there proves nothing |
| `blind/results.tsv` | every answer so far on the unseen ones |

All of them are from Wikimedia Commons, with the author, licence and file
name of each in the lists. The clips aren't in the repo: they're fetched one at a
time into `MOCKINGBIRD_BENCH_COLOUR` (`~/.cache/mockingbird-bench/colour`).
Commons asks a fast reader to stop now and then; run it again ten minutes
later and it goes on from there. **Once you've looked at how a test went and
changed the engine for it, its videos are tuning ones.** Add new ones for
the next test.

`bun evals/blind/faults.ts` plants a cast, or too little light, in 40 of the
clips already fetched and prints how much of it `color_grade` takes out, left
on `auto` and told `light: "white"`.

The judges so far were Claude Sonnet 5.6 agents. Two of them agree on which
of two versions is better 76% of the time, and 87% when the versions are
three or more places apart. They rank a feature film's own colourist low
when the film has a strong tint, so this says which grade suits ordinary
footage, not which is art. The results are in
[COLOUR_BENCH.md](../docs/COLOUR_BENCH.md).

## Tests

- `grade-checks.test.ts`: planted bad grades on a made-up picture, one for
  each check. Runs in CI.
- `blind/score.test.ts`: how answers are counted, and that the kept ones
  read back. Runs in CI.
- `checks.test.ts`: the parsers and verdicts, no ffmpeg. Runs in CI.
- `output.integration.test.ts`: plants faults in a synthetic short made with
  ffmpeg from `bench/fixtures/hello.wav` (a black second, 5 s of the sound
  6 dB too loud, a cut mid-word) and checks each fails its own check and
  nothing else. Needs ffmpeg, Whisper and the VAD model:
  `bun run test:integration`.
