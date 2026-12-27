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
- **`fit`**, `"contain"` on a clip, shows its whole picture inside the frame
  in place of that crop (#977): a wide shot in a vertical video. The rest of
  the frame is `background`, a colour like `"#101010"`, black without it.
  `zoom` and `moves` still punch into the picture, which keeps its place and
  shape, and the clip's effects change the picture and not the background. A
  `split` ignores it, as it does `focus` and `zoom`.
- **`texts`, `inserts` and `audio`** take the options `render`'s do. With
  `clip`, their times are seconds from that clip's start in the finished
  video, so they move with it when clips before it change; without, from
  the start of the video. One can run past the end of its clip, over the
  clips after it, like a title held across a jump cut; a `split` leaves an
  item that crosses it on the first half, still running on. A text can also say where its middle is across the picture (`x`, 0 to 1, with `y` down it), how big its letters are (`size`, 0.25 to 4 times a caption's) and which `font` it's in (#396): `{ "text": "Episode 4", "x": 0.2, "y": 0.1, "size": 1.5, "font": "Anton" }`. Without them it's drawn as it always was, centred and set as the captions are. Near any edge of the picture the text stops at the edge. `edit` refuses a place outside the picture, a size out of range or a font that isn't there, and says which fonts there are.
- **`transcription`**, `{ "model": "ggml-large-v3-turbo-q5_0.bin", "language": "de" }`, is the model and language the project's words are heard with, when not the user's settings. `silence` (−90 to −10 dB, default −35) is the level below which sound counts as a pause between words: the gaps that place word times and that `cut_words` lands in (#351). Lower it for a quiet room, raise it over steady background noise; `audio_stats` gives the noise floor. Words heard at a set level are cached apart from the default's. `transcribe` with the project and a `model`, `language` or `silence` sets it. With the language on `auto`, the language is detected from the first stretch heard (its start, middle and end), as `transcribe` does. **`words`**, `[{ "path", "at", "to"?, "word" }]`, are words heard wrong and fixed by hand (#408): the word said `at` seconds into the source `path` (its start as heard) reads `word`, or with `to` the whole phrase up to there, one the dictionary shows as one word (#885), in `transcribe`, `captions`, `render` and `cut_words`. `fix_word` sets them. A batch that changes `transcription` between two `cut_words` or `fix_word` ops is refused.
- **`level`** evens out loudness between sources (#265): `true` for −16
  LUFS, or `{ "target": -18 }`. `render` measures each source's sound once
  (ffmpeg's `ebur128`) and puts a `gain` on all its clips, up to 30 dB either
  way, so a quiet recording and a loud one meet in the middle. It keeps each
  speaker's own dynamics, and the finished video is still brought to its `loudness`.
  The log says what it measured and the gain it set. A source quieter than
  −60 LUFS (silence, a card) is left alone; the result names it, and any source
  the 30 dB cap held short. D5's seven speakers' spread: 21.1 LU to 1.9 LU.
- **`loudness`** is what the finished sound is brought to (#977): −30 to −6
  LUFS, such as −23 for European broadcast, or `"off"` to leave the mix at its
  own level. Without it, −14. The same limiter holds the peaks either way, so
  a loud mix doesn't clip. At any target the speech is raised to −14 before sounds are mixed under it, so the balance is
  the same and only the whole gets louder or quieter. With `"off"` nothing is
  raised: speech and sounds play at their own level times their `volume`, and
  a ducked sound still hears the speech as if at −14. Changing it redraws no
  picture. `null` clears it.
- **`ducking`** is how `duck` sounds are turned down, with
  [`render`'s settings and ranges](./MCP.md#render-options): `{ "threshold": 0.02, "ratio": 4 }`.
  A setting left out keeps `render`'s default.
- **`captions`** makes word-by-word captions for the cut as it is when it's
  rendered, as the `captions` tool does: `perCue`, `lit`, `upper`, `maxSeconds` (0.3 to
  10, default 1.2) and `pauseSeconds` (0.05 to 5, default 0.5), which say where a
  cue breaks (#741), and `y` (where their middle sits). `render` and the
  `captions` tool break cues where the project says, unless a call gives its own.
  Without them, cues break at the defaults. Leave it out, or `null`, for none.
- **`tried`** is a list of lines, one for each idea already tried for the video,
  written by the agent (50 at most, of 200 letters at most each). `edit`'s outline shows them, and
  a new conversation in the workspace is also told what the project's other
  conversations tried. They're information: nothing is refused for being close to one.
- **`look`** is the video's look ([Looks](./MCP_MOTION.md#looks)): `file` (the look module the agent wrote; in a workspace conversation it has to be in the video's own folder or a folder in it, #865), `mood` (the vibe the user picked), and `approved`, true once the user said yes to it. All three can be left out: a yes to a draft is `approved` with no `file` (#964). `{ "skipped": true }` records that the user said to edit without one. `by` is who settled it, written by the engine (#321): an edit that newly approves or skips the look sends the client `elicitation/create` naming the project, the look file and the mood, with the look's file stem as `x-mockingbird-look` in both the schema and `_meta` (Codex keeps only `_meta`) so the workspace can show its board; in a workspace conversation it names only the mood and the video, no path (#405). The user's accept saves `by: "user"`; a decline, a cancel or an error fails the whole batch and leaves the file as it was. The same look already confirmed asks nothing; an approval of another file or mood asks again.
  With no way to ask (a client without the elicitation capability or older than MCP 2025-06-18, the CLI, or `MOCKINGBIRD_LOOK_CONFIRM=off`) the engine takes the agent's word and saves `by: "agent"`. A non-interactive run (`claude -p`, say) cancels every question at once, so every edit that settles the look, and a final render that needs the yes, fails there; such a run needs `MOCKINGBIRD_LOOK_CONFIRM=off` in the server's environment. A `by` the agent sends is overwritten. Anything but `by: "user"`, old projects included, reads "on the agent's word, not confirmed by the user" in the outline and in `render`'s result.
  This can't prove a person approved: a hand edit of the JSON, a client without elicitation, or a client hook that answers the question for the user all get past it. It puts the question in front of the person, not the model.
  A final `render` of a project with graphics (texts or HTML overlays) needs the user's yes, once a project (#964). If nobody has given it, `render` asks through the same elicitation: "Use the titles and graphics you've seen in "talk"?". A yes is saved as `by: "user"` and covers every later final, with graphics added after it and with a new look, until an edit sets `look` to `null` or `approved: false`, or `skipped: false` after a confirmed skip. A look settled only on the agent's word is asked about once too. A no or a cancel fails the render, and so does a project that's gone by the time the user answers. Saving a yes leaves the project file's time as it was, so the workspace doesn't call the user's draft out of date. A client that can't show the question gets a refusal, or, where the look was settled on the agent's word, the video with the note above. Drafts, sound-only renders and cuts with no graphics never ask, and a look file that's gone stops nothing. In the workspace, the button for the full video is the yes ([WORKSPACE.md §4](./WORKSPACE.md#4-where-things-live)).
- **`split`** is `render`'s split; its clips are brought to the first
  clip's size first. A split always comes out 1080x1920, so `size` is that
  or left out.
- Paths are absolute, or relative to the project file's folder.

`edit`'s ops (a field in the wrong range fails with the range it takes):

| Op | What it does |
|---|---|
| `{op: "add", type: "clip", path, from, to, focus?, zoom?, fit?, background?, speed?, moves?, transition?, lead?, effects?, index?}` | A clip on the main track, at `index` or the end. See [Speed, moves and transitions](#speed-moves-and-transitions). |
| `{op: "add", type: "text" \| "insert" \| "audio", …}` | A text, a picture or video, or a sound, with the fields above. For a sound made by a `generator`, see [Music in a project](#music-in-a-project). |
| `{op: "add", type: "adjust", from, to, clip?, effects}` | Effects on everything under the text for its stretch. |
| `{op: "add", type: "overlay", page, from, to, clip?}` | An HTML page over its stretch. See [Overlays](#overlays). |
| `{op: "remove", id}` | Removes an item. A clip takes what's on it with it, and the cut closes up. |
| `{op: "split", id, at}` | A clip in two, at `at` seconds in its source. What starts on the second half moves to the new clip. |
| `{op: "trim", id, from?, to?}` | A clip's source times. What's on it stays on the same picture, and goes if that picture did. |
| `{op: "move", id, index}` | A clip to another place in the cut. |
| `{op: "cut_words", text, clip?, all?, margin?, snap?}` or `{op: "cut_words", from, to, clip?, margin?, snap?}` | Cuts words by quoting them. See [Text-based editing](#text-based-editing). |
| `{op: "fix_word", text, word, clip?, all?}` or `{op: "fix_word", clip, at, word}` | Corrects one word heard wrong, quoted or said `at` seconds into `clip` in the finished video. |
| `{op: "relink", from, to}` | A moved source's new path, everywhere it's named. Setting a clip's `path` instead leaves its fixed words behind (#608). |
| `{op: "set", id?, …fields}` | An item's fields (`null` clears one), or without `id` the project's. |

What the ops don't say:

- After a clip's start is trimmed, an insert's video, `moves` and tracked
  `box.path` carry on from there (#645), and so does a sound. Trimming the start
  back out gives back what was hidden.
- `trim` keeps the seconds it hid in `trimmed`, or in a sound's `skip` (#569,
  #612). `set` and `add` refuse both, and setting the item's `from`, `at` or
  `clip` forgets them.
- Unlike `trim`, `set` on a clip's `from` or `to` leaves what's on it where it is.
- `fix_word` takes one word as heard, and the new one can't have `{ } < > *` or
  a control character. It keeps the heard word's punctuation, and fixing a word
  back drops the fix.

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

- **`speed`**, 0.25 to 4, for the picture and its sound, which keeps its
  pitch. What's on the clip, the captions and the transcript are timed to the
  length it then has. A clip that lasts less than a frame is refused (#837):
  by `edit` when the project sets `fps`, and by `render` otherwise.
- **`moves`**, `[{at, focus?, zoom?, ease?}]`: where the focus and zoom are `at`
  seconds into the clip in the finished video, eased (`smooth`, the default, or
  `linear`) from the move before. The first eases from the clip's own `focus`
  and `zoom`. `split` and `trim` keep each half framed where it was.
- **`transition`**, `{type, duration}`: the clip comes in over the last
  `duration` seconds (0.04 to 5) of the one before. The cut gets that much
  shorter, and everything after it moves up. Types: `fade`, `fadeblack`,
  `fadewhite`, `fadegrays`, `dissolve`, `wipeleft`/`right`/`up`/`down`,
  `slideleft`/`right`/`up`/`down`, `smoothleft`/`right`/`up`/`down`,
  `coverleft`/`right`, `revealleft`/`right`, `circleopen`, `circleclose`,
  `radial`, `zoomin`, `hblur`, `pixelize`.
- **`lead`**, -5 to 5 seconds of the finished video: the sound's cut moves off
  the picture's. Above 0 is a J cut: the clip's sound starts that long before
  its picture. Below 0 is an L cut: the clip before's sound carries on that
  long over this one's picture. The cut's length doesn't change, and captions
  follow the sound. A clip can't have both a lead and a transition, and a J cut
  can't start the sound before 0 s of its source (#657): an older project's is
  cut to fit when read, with a note.

A move is drawn with ffmpeg's `perspective`, because filters that round the
window to whole pixels make a slow push stutter (`moving` in `render/camera.ts`
has the numbers). [RENDER.md](./RENDER.md) says which edits are copied instead
of encoded, and what happens with more than 100 clips.

### The segment cache

`render` draws a project in segments of about 10 s, keeps them in
`~/.mockingbird/cache/segments/` and draws again only those an edit changed
([RENDER.md](./RENDER.md)). Deleting the folder is safe.

### Another version of a video

`edit` with `from` (another project file) makes `project` as a copy of it, then
applies `ops`; if one fails, no file is left. `project` must not exist. Paths are
named again from the new file's folder. The copy never carries the user's yes, and
a copy into another folder carries no look. A version's draft redraws only what
differs ([the segment cache](#the-segment-cache)).

### Drafts

`render` with `draft: true` makes `<name>-draft-N.mp4`, a quick preview at half
the size. Clips from a source over 1080 lines on its short side are read from a
small copy of the stretch they use (`render/proxy.ts`). [RENDER.md](./RENDER.md)
has how much quicker one is after an edit.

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
`<name>-sound-N.m4a` at the project's `loudness`, to check the mix without the picture:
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

- `{op: "cut_words", text: "Gemini Pro,"}` cuts those words. Case and
  punctuation don't matter. Words said more than once need more of the
  sentence, the `clip`, or `all: true` for every time.
- `{op: "cut_words", from: "This is actually how most", to: "from AI models"}`
  cuts from the first words through the last, across as many clips as it spans.
- A word the dictionary made two (`geminipro` → `Gemini Pro`) is quoted as it's
  shown.
- Chinese, Japanese, Thai, Lao, Khmer and Burmese can be quoted with or without
  spaces. Letters and digits of another script stay on the word they touch: to
  cut the `iPhone` in `用iPhone拍`, quote all of it.

The project stays plain clips: each cut splits, trims or removes them, and the
outline lists what it took.

A cut through a word is what makes an edit sound chopped, and Whisper's word
times drift by up to half a second. So each word is placed again between the
measured pauses around it ([MODELS.md](./MODELS.md), `align` in
`transcript/align.ts`). A cut then keeps `margin` (default 0.2 s, 0 to 1) of the
pause beside each word kept, or less where the pause is shorter, and each edge
moves into the nearest measured pause within `snap` (default 0.6 s, 0 to 2; 0
is off). An edge with no pause that near keeps Whisper's time, and the outline
says so.

Each source is heard once and kept in `~/.mockingbird/cache/words/`
([ARCHITECTURE.md](./ARCHITECTURE.md)). A changed file, or another model or
language, is heard again. Only the stretches a project uses are decoded: one
from an hour-long source took 0.03 s and 25 MB, against 0.59 s and 264 MB for the
whole file. After that the transcript, `cut_words` and a render's captions don't
run Whisper.

Whisper often leaves out "um", stammers and repeated words, and `cut_words`
can't cut what it didn't write. Cut pauses and fillers with the `pauses` tool,
as the **retention-editing** playbook says.
