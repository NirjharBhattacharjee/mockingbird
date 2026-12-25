# mockingbird for AI clients — projects

A project file and the `edit` tool that changes it. This was
[MCP.md](./MCP.md)'s Projects section until it moved here
([#718](https://github.com/NirjharBhattacharjee/mockingbird/issues/718)); the
other tools stay there.

## Projects

A project file (`project.json`) holds one edit, so it isn't re-sent on every
call and changing the cut doesn't break the timing of what's laid over it
(#148). The agent changes it with `edit`, or by hand: it's plain JSON.

```json
{
  "version": 1,
  "size": "1080x1920",
  "fps": 30,
  "captions": { "perCue": 3 },
  "clips": [
    { "id": "c1", "path": "talk.mp4", "from": 22, "to": 26 },
    { "id": "c2", "path": "IMG_5921.MOV", "from": 63, "to": 69, "zoom": 1.1 }
  ],
  "texts": [{ "id": "t1", "text": "The *phone* clip", "clip": "c2", "from": 0.2, "to": 2, "y": 0.2 }],
  "inserts": [],
  "audio": [
    { "id": "a1", "path": "whoosh.wav", "clip": "c2", "at": 0, "volume": 0.8 },
    { "id": "a2", "path": "music.m4a", "at": 0, "volume": 0.15, "loop": true, "duck": true }
  ]
}
```

- **`clips`** is the main track: the clips play in order with no gaps. A
  clip's `from`/`to` are seconds in its own source, as `transcribe` gives
  them, and each clip can come from a different file. Every clip is cropped
  to the project's shape around its `focus`, punched in by its `zoom`,
  scaled to `size` and set to `fps` (defaults: the first clip's source), so
  a 16:9 talk and a portrait phone clip join in one 1080x1920 video. A
  source with no sound plays silence.
- **`texts`, `inserts` and `audio`** take the options `render`'s do. With
  `clip`, their times are seconds from that clip's start in the finished
  video, so they move with it when clips before it change; without, from
  the start of the video. One can run past the end of its clip, over the
  clips after it, like a title held across a jump cut; a `split` leaves an
  item that crosses it on the first half, still running on. A sound a start trim cut into has `skip`, the seconds of its file it starts from (#612); `trim` keeps it, never `edit`'s `set` or `add`. A text can also say where its middle is across the picture (`x`, 0 to 1, with `y` down it), how big its letters are (`size`, 0.25 to 4 times a caption's) and which `font` it's in (#396): `{ "text": "Episode 4", "x": 0.2, "y": 0.1, "size": 1.5, "font": "Anton" }`. Without them it's drawn as it always was, centred and set as the captions are. Near any edge of the picture the text stops at the edge. `edit` refuses a place outside the picture, a size out of range or a font that isn't there, and says which fonts there are.
- **`transcription`**, `{ "model": "ggml-large-v3-turbo-q5_0.bin", "language": "de" }`, is the model and language the project's words are heard with, when not the user's settings. `silence` (−90 to −10 dB, default −35) is the level below which sound counts as a pause between words: the gaps that place word times and that `cut_words` lands in (#351). Lower it for a quiet room, raise it over steady background noise; `audio_stats` gives the noise floor. Words heard at a set level are cached apart from the default's. `transcribe` with the project and a `model`, `language` or `silence` sets it. With the language on `auto`, the language is detected from the first stretch heard (its start, middle and end), as `transcribe` does. **`words`**, `[{ "path", "at", "to"?, "word" }]`, are words heard wrong and fixed by hand (#408): the word said `at` seconds into the source `path` (its start as heard) reads `word`, or with `to` the whole phrase up to there, one the dictionary shows as one word (#885), in `transcribe`, `captions`, `render` and `cut_words`. `fix_word` sets them. A batch that changes `transcription` between two `cut_words` or `fix_word` ops is refused.
- **`level`** evens out loudness between sources (#265): `true` for −16
  LUFS, or `{ "target": -18 }`. `render` measures each source's sound once
  (ffmpeg's `ebur128`) and puts a `gain` on all its clips, up to 30 dB either
  way, so a quiet recording and a loud one meet in the middle. It keeps each
  speaker's own dynamics, and the finished video is still brought to −14 LUFS.
  The log says what it measured and the gain it set. A source quieter than
  −60 LUFS (silence, a card) is left alone; the result names it, and any source
  the 30 dB cap held short. D5's seven speakers' spread: 21.1 LU to 1.9 LU.
- **`captions`** makes word-by-word captions for the cut as it is when it's
  rendered, as the `captions` tool does: `perCue`, `lit`, `upper`, `maxSeconds` (0.3 to
  10, default 1.2) and `pauseSeconds` (0.05 to 5, default 0.5), which say where a
  cue breaks (#741), and `y` (where their middle sits). `render` and the
  `captions` tool break cues where the project says, unless a call gives its own.
  Without them, cues break at the defaults. Leave it out, or `null`, for none.
- **`look`** is the video's look ([Looks](./MCP_MOTION.md#looks)): `file` (the look module the agent wrote; in a workspace conversation it has to be in the video's own folder or a folder in it, #865), `mood` (the vibe the user picked), and `approved`, true once the user said yes to it. All three can be left out: a yes to a draft is `approved` with no `file` (#964). `{ "skipped": true }` records that the user said to edit without one. `by` is who settled it, written by the engine (#321): an edit that newly approves or skips the look sends the client `elicitation/create` naming the project, the look file and the mood, with the look's file stem as `x-mockingbird-look` in both the schema and `_meta` (Codex keeps only `_meta`) so the workspace can show its board; in a workspace conversation it names only the mood and the video, no path (#405). The user's accept saves `by: "user"`; a decline, a cancel or an error fails the whole batch and leaves the file as it was. The same look already confirmed asks nothing; an approval of another file or mood asks again.
  With no way to ask (a client without the elicitation capability or older than MCP 2025-06-18, the CLI, or `MOCKINGBIRD_LOOK_CONFIRM=off`) the engine takes the agent's word and saves `by: "agent"`. A non-interactive run (`claude -p`, say) cancels every question at once, so every edit that settles the look, and a final render that needs the yes, fails there; such a run needs `MOCKINGBIRD_LOOK_CONFIRM=off` in the server's environment. A `by` the agent sends is overwritten. Anything but `by: "user"`, old projects included, reads "on the agent's word, not confirmed by the user" in the outline and in `render`'s result.
  This can't prove a person approved: a hand edit of the JSON, a client without elicitation, or a client hook that answers the question for the user all get past it. It puts the question in front of the person, not the model.
  A final `render` of a project with graphics (texts or HTML overlays) needs the user's yes, once a project (#964). If nobody has given it, `render` asks through the same elicitation: "Use the titles and graphics you've seen in "talk"?". A yes is saved as `by: "user"` and covers every later final, with graphics added after it and with a new look, until an edit sets `look` to `null` or `approved: false`, or `skipped: false` after a confirmed skip. A look settled only on the agent's word is asked about once too. A no or a cancel fails the render, and so does a project that's gone by the time the user answers. Saving a yes leaves the project file's time as it was, so the workspace doesn't call the user's draft out of date. A client that can't show the question gets a refusal, or, where the look was settled on the agent's word, the video with the note above. Drafts, sound-only renders and cuts with no graphics never ask, and a look file that's gone stops nothing. In the workspace, the button for the full video is the yes ([WORKSPACE_HAND.md](./WORKSPACE_HAND.md)).
- **`split`** is `render`'s split; its clips are brought to the first
  clip's size first. A split always comes out 1080x1920, so `size` is that
  or left out.
- Paths are absolute, or relative to the project file's folder.

`edit`'s ops:

| Op | What it does |
|---|---|
| `{op: "add", type: "clip", path, from, to, focus?, zoom?, speed?, moves?, transition?, lead?, index?}` | A clip on the main track, at `index` (default the end). See [Speed, moves and transitions](#speed-moves-and-transitions). |
| `{op: "add", type: "text" \| "insert" \| "audio", …}` | A text, picture or video, or sound, with the fields above. A sound can take `generator: {generator, tempo?, key?, energy?, seed?, length?}` in place of `path`: see [Music in a project](#music-in-a-project). |
| `{op: "add", type: "overlay", page, from, to, clip?}` | An HTML page laid over its stretch with its transparency: see [Overlays](#overlays). |
| `{op: "remove", id}` | Removes an item. A clip takes what's on it with it, and the cut closes up. |
| `{op: "split", id, at}` | Splits a clip in two at `at` seconds in its source. What starts on the second half moves to the new clip. |
| `{op: "trim", id, from?, to?}` | Changes a clip's source times. What's on it moves with the picture: trimming 2 s off the start moves its texts 2 s earlier, and drops any that were only on what's gone. One that started on what's gone starts at the clip's start, and keeps in `trimmed` how much of it that hid, so trimming the start back out gives it back (#569); setting its `from` or `clip` forgets it, and `set` and `add` refuse `trimmed` itself. An insert's `trimmed` changes its render (#645): its video plays from that far in, and its `moves` carry on from there, where before it started over from its first frame (a still looks the same). A tracked `box.path` loses the same stretch from its start, so it carries on too. A sound that started on what's gone starts at the clip's start, that far into its own file, and keeps it in `skip` (seconds), which a trim back out gives back the same way; `render` reads the sound from `skip` on (#612). Setting its `at` or `clip` forgets it, and `set` and `add` refuse `skip`. |
| `{op: "move", id, index}` | Moves a clip to another place in the cut. |
| `{op: "cut_words", text, clip?, all?, margin?, snap?}` or `{op: "cut_words", from, to, clip?, margin?, snap?}`; `{op: "fix_word", text, word, clip?, all?}` or `{op: "fix_word", clip, at, word}` | `cut_words` cuts words out of the cut by quoting them; see [Text-based editing](#text-based-editing). `fix_word` corrects one word heard wrong, quoted (one word as heard, said once, or in `clip`, or `all` of them) or said `at` seconds into `clip` in the finished video; it keeps the heard word's punctuation, is saved in the project's `words`, and fixing it back to the heard word drops the fix. `all` goes only with `text`, and the new word can't have `{ } < > *` or control characters. |
| `{op: "relink", from, to}` | Every clip, insert, sound and fixed word that names the source path `from` names `to` instead, written as given. A fixed word is found by its source's path, so this, not a `set` of the clip's `path`, moves a file and keeps its fixes (#608). A `from` nothing names is an error. |
| `{op: "set", id?, …fields}` | Sets fields of an item (`null` clears one), or without `id` the project's `size`, `fps`, `split`, `captions`, `level`, `look` (asks the user to confirm an approval or skip; see `look` above) and `transcription`. Unlike `trim`, setting a clip's `from`/`to` leaves what's on it where it is. |

New items get ids like `c1`, `t1`, `b1` and `a1` unless given one. A field the project
doesn't have is an error, not ignored, so a misspelling is caught. The outline `edit`
returns lists each clip at its place in the finished video, with what's on it under it:

```
two.json: 1080x1920, 30 fps, 0:15.50, captions on (3 a cue)
c4  0:00.00-0:04.00  talk.mp4 22-26
c2  0:04.00-0:10.00  IMG_5921.MOV 63-69  zoom 1.1
    t1  0:04.20-0:06.00  text "The *phone* clip" y 0.2
    a1  0:04.00  audio whoosh.wav volume 0.8
c3  0:10.00-0:15.50  talk.mp4 40-45.5
    t2  0:10.00-0:11.50  text "Back to the *talk*" y 0.2
a2  0:00.00  audio music.m4a volume 0.15 loop duck
```

A project's captions come from the same word cache as text-based editing,
so a render only hears what no call has heard before.

In a project folder the workspace versions (#370), each `edit` that changes the project saves a version, titled with what changed in words, and `motion` does for a page in that folder. Only `.json`, `.html`, `.css` and `.js` files, the small files beside a project file (a look, a graphic's source) and the pictures and other files a page shows are versioned, never footage, assets, renders or a hidden file ([WORKSPACE.md §4](./WORKSPACE.md#4-where-things-live)), and a folder nobody made a project is left alone. A page in such a folder may also read the project's `footage/` and `assets/`, which is where a thread's links lead.

### Speed, moves and transitions

A clip can also have:

- **`speed`**, 0.25 to 4: the picture and its sound faster or slower
  (`setpts`, and `atempo` for the sound, which keeps the pitch). The clip
  lasts its source stretch over its speed, and what's on it, the captions
  and the transcript are timed to that. A clip that lasts less than one
  frame is refused (#837): by `edit` when the project sets `fps` (0.1 s at
  speed 4 is 0.025 s, under a frame at 30 a second), and by `render` at the
  source's rate otherwise.
- **`moves`**, `[{at, focus?, zoom?, ease?}]`: the framing changes as the
  clip plays. Each move says where the focus and zoom are `at` seconds into
  the clip, eased from the move before it (`smooth`, the default, or
  `linear`), starting from the clip's own `focus` and `zoom`. A slow
  push-in, a move from one speaker to the other, a pull-out to reveal the
  screen. `split` and `trim` keep each half framed where it was.
- **`transition`**, `{type, duration}`: the clip comes in over the last
  `duration` seconds of the one before, with ffmpeg's `xfade` for the
  picture and `acrossfade` for the sound. The cut gets that much shorter,
  and everything after it moves up. Types: `fade`, `fadeblack`,
  `fadewhite`, `fadegrays`, `dissolve`, `wipeleft`/`right`/`up`/`down`,
  `slideleft`/`right`/`up`/`down`, `smoothleft`/`right`/`up`/`down`,
  `coverleft`/`right`, `revealleft`/`right`, `circleopen`, `circleclose`,
  `radial`, `zoomin`, `hblur`, `pixelize`.

- **`lead`**, -5 to 5 seconds of the finished video (after `speed`): the sound's cut moves off the picture's. Positive
  is a J cut: the clip's sound starts that long before its picture, over the end of the clip before, so the next
  speaker is heard before they're seen. Negative is an L cut: the clip before's sound carries on that long over this
  clip's picture, as when the picture cuts to b-roll or a reaction while someone finishes a sentence. The cut's length
  doesn't change; captions follow the sound. A clip can't have both a lead and a transition, which blends the sound
  already. A J cut can't start the sound before 0 s of its source: a lead is at most `from` over `speed` (#657).
  An edit can't set more; an older project's larger lead is cut to fit when read, with a note, and saved at its next edit.

A move is drawn with ffmpeg's `perspective` filter, which places the window
to a fraction of a pixel each frame. Filters that round the window to whole
pixels make a slow push stutter: on a 1x to 1.15x push over 4 s, the change
from one frame to the next measured 7.6 ± 3.9 with `scale` and `overlay` and
9.0 ± 2.7 with `zoompan`, against 3.4 ± 0.3 for a reference rendered at 4x
and scaled down. `perspective` measured 3.1 ± 0.06, as fast as the others.

A 15.5 s 1080x1920 project of the talk with a 3.5 s push from the whole
slide to the webcam in its corner, a dissolve to the 4K phone video, and a
fade through black to the talk at 1.25x, with captions, rendered in 15.6 s
on an M3 at −14.1 LUFS, exactly as long as its outline said.

An edit of more than 100 clips that renders in batches is split only where
no transition joins two clips, so transitions work in an edit of any length.
More than 100 clips in a row, all joined by transitions, are rendered in one
pass, and refused only if the computer hasn't the memory or open files for it.

When nothing is drawn over the picture and every clip plays as recorded,
`render` copies the stretches of the source that are already H.264 at the
output's size and rate, and encodes only around each cut and the zoomed
clips. A long-form edit of 35 s clips rendered 4.6x faster this way, and
the copied frames are the source's, untouched
([RENDER.md](./RENDER.md)).

### The segment cache

`render(project)` renders a project in segments of about 10 s and keeps them
in `~/.mockingbird/cache/segments/`. The next render after an edit renders
only the segments the edit touched and joins the rest from the cache; the
result says how many were reused (`26 of 28 segments reused`). A segment is
keyed by its clips and their sources, the captions, texts and inserts over
it, the look and the engine's code, so a changed source file, word or engine
renders it again. On the 6.5-minute v2 edit, changing one text took 16.4 s
instead of about 75 s ([RENDER.md](./RENDER.md)).
Deleting the folder is safe.

### Drafts

`render` with `draft: true` makes a quick preview to check the cut with:
half the size, encoded with x264's `ultrafast`, saved as
`<name>-draft-N.mp4`. In a project, clips from a source bigger than 1080
lines on its short side (a 4K phone video) are read from a proxy: 720 lines
of H.264 made from only the stretch each clip opens, kept in
`~/.mockingbird/cache/proxies/` and used again by the next draft. A final
render always reads the source. A draft keeps its own segments in
`~/.mockingbird/cache/segments-draft/`, so the next one renders only what an edit changed.

On an M3, a one-minute 1080x1920 project of two clips from a 4K HEVC phone
video: the render took 37.4 s, the first draft 29.9 s (making its proxies,
52 MB), and every draft after it 6.3 s, before drafts kept segments. With them, on an 88 s 1080p cut of nine clips, a draft after a one-clip trim takes 3.1 s instead of 7.6 s, and one after a text change 3.3 s. A long clip is kept in 10 s pieces and each caption line once drawn (#567), so on one 75 s clip with 120 lines of text a draft after a text change takes 2.2 s instead of 11.3 s.

### Overlays

An overlay is a motion graphics page on a project's timeline: a title card,
a lower third, a callout. `{op: "add", type: "overlay", page:
"/abs/lower.html", clip: "c2", from: 1, to: 4}` keeps it as an insert whose
picture is the page, so it stays on its clip through `split`, `trim`,
`move` and `remove`, and the outline lists it as `overlay lower.html`.

`render` draws the page on its own for its stretch, at the project's size
and rate, in the pinned Chrome under the same no-network sandbox as
`motion`, keeping its transparency (ProRes 4444), and lays it over the cut
like b-roll, under the captions. The page is written as for `motion`
([HTML pages](./MCP_MOTION.md#html-pages)), without `path`: it gets `mockingbird.width`,
`height`, `fps`, `duration` and `frame`, and anything it doesn't paint
shows the video. Its `mockingbird.audio` joins the project's sound, timed
from the overlay's start; one timed after the overlay ends isn't played (#948). Each rendered overlay is kept in
`~/.mockingbird/cache/overlays/`, by the page's folder (each file's name,
size and time) and the size, rate and length, so a render after an edit
draws only the overlays that changed. Project files in that folder and the
renders, drafts and sound files named after them don't count, unless the page,
or a `.js`, `.mjs` or `.css` file in that folder or below, names one, as it is
or escaped (`my%20film`, `a&amp;b`). A name a script puts together isn't seen.
On an M3, a 9 s project with a kit
title card and lower third rendered in 4.3 s, and again after a `split`
and a `remove` in 1.7 s.

### Music in a project

A project's sound can be generated instead of a file: `{op: "add", type:
"audio", generator: {generator: "/abs/lofi.js", tempo: 80, key: "A minor",
energy: [[0, 0.2], [30, 0.8]], seed: 1}, volume: 0.15, duck: true}`. The
generator is one of [`music`](./MCP_MOTION.md#music)'s. `render` makes the bed as long as
the video from where the sound starts, or `length` seconds when it's given
(a bed under just the intro of a long edit), and keeps it in
`~/.mockingbird/cache/music/`, by the generator's folder of modules and its
arguments, so a render after an edit reuses it. Making the bed waits a
minute plus a second for each second of music, so a long bed isn't cut off
(#266). The plugin's generators make a bed in time that grows with its
length: on an M3, 60 s of `corporate.js` took 5 s and 600 s took 44 s
(#272).

`render` with `project` and `soundOnly: true` (`sound: true` still works, the old name) saves the sound alone as
`<name>-sound-N.m4a` at −14 LUFS, to check the mix without the picture:
nothing is drawn or encoded, and captions aren't transcribed. Overlays'
sounds aren't in it. On an M3, a 12 s project with speech and a lo-fi bed:
the sound alone in 2.5 s (making the bed), then full renders in 1.2 s and
1.1 s, the bed reused; all three at −14.3 LUFS.

### Text-based editing

`transcribe` with a `project` gives the cut as text:

```
talk.json: the words in the cut (4:11.40)
c1  0:00.00  talk.mp4 0-251.4
    [0:12.36] So for our first prompt we gave Gemini 3 a very generic prompt which was generate a YouTube thumbnail for YouTube where a fox is
    [1:32.16] But we had to refine it so we used the same create framework in Gemini Pro, Gemini 3 Pro, with deep research and thinking enabled
```

and `cut_words` cuts by quoting it, the way an editor edits a document:

- `{op: "cut_words", text: "Gemini Pro,"}` cuts those words. Matching ignores
  case and punctuation. The words must be said once in the cut; if they're
  said more often, quote more of the sentence, give the `clip`, or add
  `all: true` to cut every time they're said (`{text: "like", all: true}`).
  A word the dictionary made two (`geminipro` → `Gemini Pro`) is quoted as
  it's shown. Chinese, Japanese, Thai, Lao, Khmer and Burmese have no spaces,
  so Whisper's tokens are split into words by the platform's word breaker
  (`Intl.Segmenter`), and a quote can be written with or without spaces.
  Letters and digits of another script stay on the word they touch, so
  `iPhone` in `用iPhone拍` can't be cut or fixed on its own: quote `用iPhone拍`.
- `{op: "cut_words", from: "This is actually how most", to: "from AI models"}`
  cuts from the first words through the last, a sentence or a whole tangent,
  across as many clips as it spans.

Each cut is made by splitting, trimming or removing clips, so the project
stays plain clips; what's on a clip that's cut away goes with it, and the
outline lists what each cut took.

Where the cut lands matters more than the words: a cut through a word is
what makes an edit sound chopped. Whisper's own word times drift by up to
half a second over its 30-second window, so the words are placed again
before they're kept:

1. Whisper runs with DTW timestamps (`--dtw` with the model's preset, which
   needs flash attention off): a point inside each word from the model's
   attention, which doesn't drift.
2. ffmpeg's `silencedetect` measures the pauses (under −35 dB for 80 ms or
   more).
3. A word starts where the last pause before its point ends, and ends where
   the first pause after it starts.

A cut then runs from `margin` (default 0.2 s, 0 to 1) into the pause after
the last word kept to `margin` before the next word kept (less where the
pause is shorter), moved into the measured pause nearest each edge within
`snap` (default 0.6 s, 0 to 2; 0 keeps Whisper's times). An edge with no
pause that near keeps Whisper's time, and the outline says so. On a talk,
Whisper put "create" 0.5 s early, inside the pause before it, so cutting
"Gemini Pro," took "framework in" until DTW and the pauses placed the words.

Each source is heard once and kept in `~/.mockingbird/cache/words/`, keyed by
the file's path, size and modified time, the model and the language, so a
changed file or another model is heard again. So is an MPEG-TS whose clock
starts again, heard at the wrong times before #1170. Only the stretches a project
uses are decoded and heard: a short from an hour-long podcast hears the
minute it uses (decoding a stretch of an hour-long source took 25 MB and
0.03 s, against 264 MB and 0.59 s for the whole file). Two calls filling one
source's words take turns. An `edit` whose project changed while its words
were being heard hears what the project asks for now before it applies.
The first `transcribe` of a 4-minute talk took 37.0 s on an M3 (28.2 s
without DTW); after that, the transcript and every `cut_words` take no time,
and a render's captions don't run Whisper.

Whisper writes down what was meant more than what was said: it often
leaves out "um", stammers and repeated words ("create, create framework"
came out "create framework"). It can't cut what it didn't write, so pauses
and fillers are better cut with the `pauses` tool, as the
**retention-editing** playbook says.

A project renders to the same video the same edit gives as `render`'s
parameters: on a 17.5 s vertical edit of three clips with a title and
ducked music, every frame matched and both came out at the same loudness.
A 15.5 s project joining a 1080p60 screen recording and a 4K HEVC portrait
phone video, with captions, rendered in 17.3 s on an M3, most of it hearing
the clips for the captions; the phone video is 5 GB.
