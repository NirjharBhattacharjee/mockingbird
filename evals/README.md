# evals

Checks on what mockingbird makes. Development only: nothing in `apps/` or
`packages/` imports this folder. Only [`eval:shots`](#evalshots-a-3d-shot-from-the-workspace)
and [`eval:spread`](#evalspread-how-varied-and-how-fitting) call an AI model,
and both ask first. Nothing in CI does. Speech is heard by the same local
Whisper the engine uses. `eval:blind` and `eval:eyes` use the network too:
they fetch openly licensed clips when you run them.

Topic numbers are chapters of Chip Huyen's *AI Engineering* (AIE).

## `eval:output`: a finished render

```sh
bun run eval:output <video> [--project <project.json>] [--kind short|long|demo] [--said <text file>]
```

It prints one line per check: `pass`, `fail`, `skipped` (not measurable
here, with the reason) or `report` (off the aim, or with no aim to judge it
by), then the number it measured. Only what's broken fails: missing picture or
sound, clipped sound, a word cut in half, and black that no transition
explains. A number an editor can choose is a `report`. It exits 1 if any check
fails, so `grep ^fail` lists what to fix.

`--kind` defaults to `short` for a portrait video and `long` otherwise.

Every bar is the reviewer's (`plugin/agents/reviewer.md`). Change a bar
there first, then here.

| Check | Pass | Otherwise | How | AIE |
|---|---|---|---|---|
| streams | picture and sound | fails; a demo with no sound is a `report`, since only its brief says whether it should be silent | `probe` | 3.3 |
| size, length | a short is 1080x1920 and 15 to 180 s | `report`; long-form and demos are skipped (the reviewer checks them against the source or brief) | `probe` | 3.3 |
| loudness | -14 LUFS ±1, or with `--project` its `loudness` (no aim when that's off), and true peak at or below -1 dBTP | `report`; clipped (sample peak at full scale) or silent fails | `audioStats` (ebur128) | 3.3 |
| music under voice | the sound between phrases 18 dB or more under the voice | `report`; skipped with no speech or no VAD model | `audioStats` (Silero VAD) | 3.3 |
| black frames | none | with `--project`, black inside a `fadeblack` is a `report` and any other fails, however short; without one it's a `report` | ffmpeg `blackdetect=d=0` | 3.3 |
| freezes | none of 0.5 s or more | `report` | ffmpeg `freezedetect=n=-60dB:d=0.5` | 3.3 |
| cuts in pauses | with `--project`: every clip's `from` and `to` (its sound's, with a J or L cut) within 0.1 s of a pause in its source, so no cut lands mid-word. A source's own start and end aren't cuts and aren't counted | fails | `findPauses` over 2 s around each edge, 0.1 s or longer under -35 dB | 3.3 |
| words | no aim | with `--said`: a `report` of the word error rate of the render's speech against the text, edits and words summed over the whole text | `transcribe`, then `wordDiff` | 3.4 |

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
- With `--project`, `fadeblack` is the only black it knows. A black card, or
  footage that's black itself, fails the same as a dropped frame.
- It can't see captions, spelling or what the user asked for. The reviewer
  checks those.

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
bun run eval:blind sheets <folder> [--test unseen-4] [--versions "camera apple natural warm old=<commit>"] [--limit n] [--apart n]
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
whole project as an agent would, `name=<commit>`, the grade that commit's
own fit makes of a clip with no faces found, or `name=<checkout>`, a path with
`bun install` done in it, whose whole `color_grade` is run. To see what a
change to the engine does, compare `natural` with a checkout from before it,
and add `--apart 1`: it leaves out the stills the first two versions draw
within 1 of 255 of each other, where a judge can only toss a coin.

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
[COLOUR_FILM.md](../docs/COLOUR_FILM.md#the-blind-comparison).

## `eval:eyes`: does an agent grade better with these tools?

`eval:blind` asks which grade the engine makes is best. This asks what an
agent makes of the engine's tools: faults a camera could have are planted in
clips whose light is known, and agents with one version's tools and page
grade the same projects as agents with another's. It calls no AI model: it
writes briefs, runs the tools, and scores.

```sh
bun run eval:eyes labels <labels folder>
bun run eval:eyes make <folder> --labels <file> --labels <file> --arm today=<checkout> --arm new=<checkout>
bun run eval:eyes score <folder>
bun run eval:eyes sheets <folder>
bun run eval:eyes score <folder>
```

1. **`labels`** fetches the clips `eyes/clips.txt` lists (test `unseen-5`,
   into `~/.cache/mockingbird-bench/colour/eyes`) and draws them, nine to a
   sheet. A clip that cuts to another picture is left out: one grade can't
   suit both, and agents told of a cut split the clip.
   Give `label.md` to two judges. Only what both say alike counts.
2. **`make`** builds twelve projects of six clips from what they agreed on.
   It writes eight, or with `--set held` the four kept back, which nobody
   looks at until a rerun. `--seed 2` plants new faults in the same projects.
   Each checkout needs `bun install` done in it. Every arm gets the same
   clips. Its folder has a number and no name, and `<folder>/briefs/1/p1.md`
   is for one agent: a new one for each brief, the same model and effort for
   all. `p1-check.md` is for a fresh agent that may correct the grade, when
   that's what's tested. Give it to both arms or to neither.
   It stops when a checkout's path has an arm's name in it, as `colour-today`
   has for `today`: an agent sees that path.
3. **`score`** reads the saved projects. `--clips` adds a line for each clip:
   its fault, whether it's right, and what's left.
4. **`sheets`** draws each shot with its neighbours in the cut, a row a
   version, shuffled. A judge who built none of it answers `judge-*.md`, and
   the next `score` counts the answers. It won't draw over sheets that have
   answers: move those away first.

What was planted is in `<folder>-key`, with the clean clips. No brief names
it. To be sure an agent can't look, start each from its own folder, with a
shell that runs only `./tool` and a reader that sees only that folder:

```sh
cd <folder>/1/p1 && env -i HOME="$HOME" USER="$USER" PATH="$PATH" CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 \
  claude -p --model <model> --effort medium --tools "Bash,Read" --setting-sources "" --strict-mcp-config --mcp-config '{"mcpServers":{}}' \
  --disable-slash-commands --permission-mode dontAsk --settings '{"permissions":{"allow":["Bash(./tool *)"]}}' < <folder>/briefs/1/p1.md
```

`./tool` runs that arm's engine through `<folder>/engines/1`, and everything
it writes stays in the project's folder. `./tool help` lists that engine's
tools, and `./tool help <name>` gives one's description and arguments, as a
client would. Neither counts as a call.

### What's planted

In the eight: 28 clips with one fault each (16 casts of 0.4 to 1.5 stops of
warmth, 0.15 to 0.5 of green, or both; 6 too dark by 1 to 2 stops; 6 too
bright by 0.7 to 1.5) and 20 left alone, half neutral and half in coloured
light or at night. The held four have half as many of each. A project can
hold two stretches of one video, one of them with a fault.

Only a clip with little near white is made too dark: under 0.85 of full light
at its 95th percentile, and under a hundredth of it burnt. Undoing the
shoulder on a brighter one turns tints nobody can see into a cast nobody
planted. The others get a cast or too much light.

The display curve and a camera's soft shoulder are undone, each channel gets
more or less light, and the shoulder and the curve go back on. The shoulder
is a model: no camera's own is known. Every clip is encoded the same way, in
10 bits, with a fault or without.

### How it's scored

- **A cast**: what a grey surface still has of it after the clip's
  temperature, tint, wheels, gains, CDL and channel curves, less the warmth a
  film leaves in on purpose. Right within 0.35 stops of warmth and 0.13 of
  green. A `color` or `lut` effect, a grade's `look` or library `lut`, and
  anything on a part of the picture can't be read, and the table says so.
- **Too dark or too bright**: the finished picture's median, against the
  same checkout's plain grade of the clip with exactly that fault's stops
  taken out by its `exposure`. Right within half a stop.
- **A clip left alone** was moved when it went past either, its light measured
  against the same checkout's plain grade of it. So one left with no grade at
  all can count as moved: beside graded ones it stands out.
- **A clip the agent split** is scored by the piece with its middle, the frame
  the judges see. One whose middle is gone is a miss, and the table names it.
- **An adjustment layer** over that frame counts after the clip's own effects.
- **A grade its own engine can't use** is a miss, and the table says why. A
  project the scorer itself can't read is named and left out of the numbers.
  The bar's first four parts are then "not yet".
- **The jump** at the cut between two clips of a place is how differently
  they miss, in tolerances. What's in view differs, so the pictures
  themselves aren't compared.

The bar was set before anything was run. The new arm has to meet all five:

1. At least four thirds as many faults put right, and at least four more.
2. At most one more of the clips left alone moved.
3. Its worst cast left no bigger. Green counts by its own tolerance.
4. The cut between a place's two clips jumps less on more pairs than it jumps
   more. Two jumps within 0.1 of a tolerance of each other are the same.
5. The judge puts it over the other on at least eight more clips than under.
   It's "not yet" until every sheet has an answer.

Three things in the table are outside the bar: casts past 1 stop of warmth
or 0.5 of green counted apart from the rest; whether too little or too much of
each missed cast was taken out; and the light of a clip made too dark or too
bright against the same checkout's plain grade of it before the fault.

The scorer's own notes stay in `~/.cache/mockingbird-bench/colour/home`, and it
never opens `~/.mockingbird`.

Ranges are 95%, over videos. The things measured with a doubt are the
lines of a reply with `. doubt: ` in them. Those whose only reason is `near
white` are counted apart: that's about the camera's curve, not a point that
missed its thing. A change of either wording needs one in `call.ts`.

### Calling a tool by hand

```sh
bun evals/eyes/call.ts --engine <checkout> [--in <folder>] <tool> '<json>'
```

It starts that checkout's own MCP server for the one call, prints the reply's
text and writes its pictures to files. Everything the engine keeps goes in
`.engine` in the folder, and it refuses the real `~/.mockingbird`. A new
process each time means nothing is remembered between two calls, so a version
that keeps its reads in memory is slower here than in a client.

## Tests

- `grade-checks.test.ts`: planted bad grades on a made-up picture, one for
  each check. Runs in CI.
- `blind/score.test.ts`: how answers are counted, and that the kept ones
  read back. Runs in CI.
- `eyes/eyes.test.ts`: the planted faults, the counts, the key, what's left of a
  cast, the tolerances and the bar. Runs in CI.
- `eyes/eyes.integration.test.ts`: a cast and an exposure planted in a grey
  ramp read back within a tenth of a stop, and a call of this checkout's own
  tools. Needs ffmpeg.
- `checks.test.ts`: the parsers and verdicts, no ffmpeg. Runs in CI.
- `output.integration.test.ts`: plants faults in a synthetic short made with
  ffmpeg from `bench/fixtures/hello.wav` (a dropped black frame, 5 s of the
  sound 6 dB too loud, a cut mid-word) and checks each fails its own check and
  nothing else. A `fadeblack`, a held second and a square picture must each be
  reported and fail nothing. Needs ffmpeg, Whisper and the VAD model:
  `bun run test:integration`.

## `eval:shots`: a 3D shot from the workspace

In an earlier test (#982) an agent on the command line drew 3D shots. This
asks for ten of the same shots in a real workspace conversation, and has
three judges compare them with the test's clips. It's a report, not a gate.

```sh
MOCKINGBIRD_HOME=<tools> bun apps/daemon/src/cli.ts models pull chrome
export CLAUDE_CODE_OAUTH_TOKEN=...   # from `claude setup-token`
bun run eval:shots --row before --engine <checkout of 2803cb20> \
  --clips <the test's clips> --tools <tools> --out <folder>
```

| Row | Engine | What the user writes |
|---|---|---|
| `before` | `--engine`: `2803cb20`, before the fixes, with `bun install` done in it | "Make a 3-second 3D shot:" and the shot |
| `after` | this checkout, or `--engine` | the same |
| `after-bar` | the same as `after` | the same, plus the five points the judges score |

The model is `claude-opus-5-6`, which drew the test's clips. The effort is the
workspace's default, as it was in the test. `--model` and `--effort` change
them, and stay the same for a row once its first shot is done.
`--shots s04,s05` draws some of the ten. `--clips` has one video a shot, its
name starting with the shot's id. They aren't in the repo.

`--out` gets `table.md`, `sheet.html` (a frame of every clip, and what the
judges said), the clips, and each conversation. The table has each row's
score, minutes, questions, what drew each shot, and the engine's commit,
model, effort and SDK. An engine with changes that aren't committed is refused,
since nobody could tell later what was tested. `--changed` allows it, and the
table says "with changes".

### What it costs

The test's ten clips took 123 minutes and would cost $16.62 at list prices.
So one row is about two hours and $17 of your Claude plan. Its thirty
judgings add about half an hour and $4. All three rows are about eight hours
and $60. A shot is stopped after 60 minutes and counts as no clip.

It prints the cost of what's left and starts only on a yes typed in a
terminal. It never runs in CI. Ctrl+C ends everything it started. The same
command then goes on from there: a shot or a judging that's done isn't done
again. A judging is done again only when a new row has joined it, or when its
shot is drawn again: delete the shot's `.json` in the row's folder for that.
A judge has 10 minutes to answer, three times.

### What the agent may do

It answers yes to every permission question, and "You choose" to every
question for the user, and counts both. When the agent stops without a
finished video it gets "You choose" too, up to five times, counted as a
question. If all it ever makes is a draft, the draft is judged.

The agent, and each judge, works in a macOS sandbox (`shots/box.sb`), so this
is Mac only. Before it asks for a yes, the command checks that the sandbox
holds on this version of macOS, and stops if it doesn't. In it:

- It writes to the run's own temporary folder and to what the Metal and clang
  compilers keep, nowhere else.
- In the home folder it reads Claude's own program and nothing else. It reads
  the system and what's installed for everyone, such as Homebrew, Xcode's
  tools and the apps in `/Applications`.
- It can't open an app, control one, or leave a job to run later.
- The network is open. The agent needs it, and nothing limits it to that. This
  Mac's own addresses are included: a server you have running on `127.0.0.1`
  answers it, so stop what shouldn't.

The engine runs from a copy in the run's folder. macOS can't start a sandbox
inside another, so in that copy `motion` doesn't start its own around Chrome.

Of your sign-in it uses only the token in `CLAUDE_CODE_OAUTH_TOKEN`, which
the agent's own programs can read too. It doesn't use your settings, plugins
or `~/.mockingbird`. An API key in the environment isn't passed on.

Make a token for this and use it for nothing else. It
[lasts a year](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token),
and Claude's docs don't say how to take one back. The runner takes it out of
everything it prints and saves, the conversations included.

After each shot everything left in the sandbox is ended and the folder
removed. If the runner itself is killed with `kill -9`, it can't do that:
look for `/private/tmp/mb-shots-*`.

### Reading the result

This was written before the first run.

- Ten shots can show a difference of about 0.7 points out of 10, and nothing
  smaller. Five could only show 1.2.
- The test's clips averaged 7.5 on these ten shots. The goal is met when the
  `after` clips average no more than 0.7 below them, judged side by side.
  Use the test's scores in the same table, not the 7.5: judges score a clip
  differently beside other clips.
- `after-bar` tells whether the difference is the tools or the wording. The
  test's makers knew what the judges would look for, and a user won't write
  that.
- A shot with no clip loses: last place, and 1 on every point.
- The judges are Claude models that see stills: eight frames across the clip,
  four in a row and one at full size. Watch the clips as well.
- Ten shots can't show which kind of shot got better, or how another model,
  another agent or a longer video would do. One try at each shot doesn't
  show how much the same request varies.

`conversation.ts` holds the conversation itself (start a server, send the
words, answer, collect the clip) and knows nothing of shots or judges.

## `eval:spread`: how varied and how fitting

Do two versions of the playbooks make an agent's videos more varied or more
alike, and better or worse? For each version this asks for the first six
seconds of two made-up talks, three times each, in a real workspace
conversation. Two judges see both versions' openings of a talk side by side,
under shuffled letters, group them by idea and score each 1 to 5. It's a
report, not a gate.

```sh
MOCKINGBIRD_HOME=<tools> bun apps/daemon/src/cli.ts models pull chrome
export CLAUDE_CODE_OAUTH_TOKEN=...   # from `claude setup-token`
bun run eval:spread --base origin/staging --head <ref> --tools <tools> --out <folder>
```

`--base` and `--head` are commits, tags or branches of this checkout. Each
one's files are copied under `--out`, which has to be outside the checkout,
and `bun install` runs there. `--model` runs the same thing on another Claude
model, such as `claude-haiku-5-5`; the judges stay Claude Opus. `--effort` is
the workspace's default unless you set it, and `--runs` is 3.

`--out` gets `table.md`, `sheets/<talk>-<version>.jpg` (six stills of each
opening, a row a run), the clips, and each conversation. The table has, for
each version, the different ideas among its openings of each talk, and the
means of fit, legibility, craft and "would keep watching".

### What it costs

The default is 12 runs and 4 judgings. The same openings made by hand took 1.4
to 3.4 minutes each (#963), so it's about half an hour and, as a guess, $5 of
your Claude plan at list prices. The table says what the runs did cost, without
the judges. A run is stopped after 20 minutes and counts as no video.

It prints what's left and starts only on a yes typed in a terminal. It never
runs in CI. Ctrl+C ends everything it started, and the same command then goes
on from there. The agent and each judge work in the same macOS sandbox as
[`eval:shots`](#what-the-agent-may-do), with the same answers to their
questions and the same care for the token.

### Reading the result

A few runs can show a large difference and can't show a small one. Three
openings of a talk can tell "one idea three times" from "three ideas", and not
much between. The judges are the same kind of model as the one that draws by
default, see six stills and no motion, and two talks and one kind of video
say nothing about the rest. Look at the sheets as well.
