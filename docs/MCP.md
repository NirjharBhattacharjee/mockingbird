# mockingbird for AI clients (MCP)

`mockingbird mcp` gives an AI agent, such as Claude Code, Codex, Cursor or
Gemini CLI, mockingbird's video editing tools: transcription with word times,
stills, word-by-word captions, cutting and framing, motion graphics, and a
dictionary of names. Ask your agent to "cut three shorts from this talk", and
it reads the footage with these tools on your computer, decides the edit with
its own model, and renders it here.

## Where your text goes

mockingbird itself still calls no model in the cloud, and `mockingbird mcp` opens no port. The
server talks to the client over stdin and stdout only (tools, prompts, progress notifications for a call that sends a `progressToken`, an elicitation question when an edit approves or skips a look or a final render needs the user's yes, or `color_notes` is to keep a note, and `notifications/cancelled`, which stops a call: a cancelled `render`, `motion`, `transcribe`, `scenes`, `pauses`, `frames`, `audio_stats`, `sync`, `track`, `scopes`, `color_match` or `color_lut` has its ffmpeg, Chrome and whisper-server killed and its VAD scan stopped, cleans up as on any failure and gets no reply; SIGTERM cancels every call the same way before the server exits, which is how the workspace stops it; a server killed outright (SIGKILL) has its programs killed too, by a small shell beside each one; a client that only closes stdin still gets its answers), and it runs only while
the client has it open. **What a tool returns goes wherever that client sends
it.** If the client is a cloud model, the transcript goes to that model's
provider, the same as if you'd pasted it into a chat. A client backed by a
local model (Ollama, for example) keeps everything on the Mac.

Nothing is exposed until you register the server with a client.

## Register it

`mockingbird setup` does this for Claude Code, Cursor, Codex, Gemini CLI and
VS Code, after asking. By hand, Claude Code:

```sh
claude mcp add mockingbird -- mockingbird mcp
```

Any other client takes the same command. In a JSON config (Claude Desktop's
`claude_desktop_config.json`, Cursor's `mcp.json`):

```json
{ "mcpServers": { "mockingbird": { "command": "mockingbird", "args": ["mcp"] } } }
```

If the client can't find `mockingbird`, give the full path. A JSON config
won't expand `~` or `$(...)`, so write it out: `/Users/<you>/.local/bin/mockingbird`
after the curl install, or `/opt/homebrew/bin/mockingbird` with Homebrew.
`command -v mockingbird` prints it. On Windows the command is a `.cmd` file,
which many clients can't start directly, so `setup` writes `"command": "cmd"`
with `"args": ["/c", "C:\\Users\\<you>\\.mockingbird\\bin\\mockingbird.cmd", "mcp"]`.

### Claude Desktop

Besides the JSON config, Claude Desktop installs a bundle, `mockingbird.mcpb`:
double-click it and choose Install. Nothing needs configuring. It arrives
attached to the next release, one file for macOS, Linux and Windows, and
hasn't yet been tried in Claude Desktop itself.

- **It needs mockingbird installed** ([README](../README.md#-install)), with
  ffmpeg and the speech model the installer fetches. The bundle is a 43 KB
  launcher, not an engine, and makes no network call. With no mockingbird on
  the computer its one tool, `install_mockingbird`, gives the command to run
  in Terminal or PowerShell; restart Claude Desktop afterwards.
- **A chat needs file access** for a full edit: `frames` and `motion` take and
  return paths. Cowork, Code or a filesystem extension has it. Without, tools
  that take a path and return text, like `status`, `transcribe` and `render`
  from clips, still work.
- **Update:** the bundle holds no engine, so a new mockingbird release needs no
  new bundle. Update mockingbird as in [Updating](./README.md#updating). To
  replace the bundle itself, open a newer `.mcpb` the same way.
- **Remove:** uninstall it in Claude Desktop's extension settings.
  `mockingbird uninstall` removes mockingbird itself.
- **Use one way in.** With the bundle, don't also add the JSON entry, or the
  Claude Code plugin to a Cowork session, or every tool shows twice.

Design and status: [MCPB.md](./MCPB.md).

## Tools

What each tool is for. A client gets the full list from the server, with every
option, its range and its default, and that list is the one to go by
(`apps/daemon/src/*/tools.ts` holds the text).

| Tool | What it does |
|---|---|
| `transcribe` | A file's words with their times, or the words in a project's cut. See [Text-based editing](./MCP_PROJECTS.md#text-based-editing) |
| `captions` | Word-by-word captions for a cut or a project, as SRT with each word's start |
| `edit` | Changes a project file, an edit kept between calls. See [Projects](./MCP_PROJECTS.md#projects) |
| `render` | Makes the MP4 from a project, or from clips of one video. See [Render options](#render-options) |
| `export` | A project as FCPXML and OpenTimelineIO. See [Exporting to an editor](#exporting-to-an-editor) |
| `frames` | Stills from a video with their times, or all of them on one sheet, which is in the reply too for a client that can't open files. Each is the frame a clip cut there opens on |
| `scenes` | The changes of shot in a video, and its pace |
| `pauses` | The pauses in the sound, and the clips that leave them out |
| `measure` | A finished video's size, length and loudness |
| `audio_stats` | What a file's sound measures. See [Measuring sound](#measuring-sound) |
| `scopes` | What a colourist reads off the scopes, as numbers. See [Effects](#effects) |
| `effects` | The effects a clip can take, with their settings. See [Effects](#effects) |
| `color_read` | Shows a project's footage and measures it, and changes nothing. See [Reading a project's colour](#reading-a-projects-colour) |
| `color_notes` | What the user has said about colour and grades they liked, kept for every later video. See [Colour notes](#colour-notes) |
| `color_grade` | Grades a project's footage in one call. `cast` and `exposure` put right what the camera did to the clips named, and `places` grades each room and light as one. See [COLOUR_FILM.md](./COLOUR_FILM.md) |
| `color_match` | Gives a clip the look of a reference. See [COLOUR_MATCH.md](./COLOUR_MATCH.md) |
| `color_lut` | The LUT library, and the files colourists swap. See [COLOUR.md §10](./COLOUR.md#10-the-lut-library-and-interchange-files) |
| `track` | Follows a box through a video, so a mask or a picture can move with it. Or writes the person's matte as a file: see [Effects](#effects) |
| `sync` | Lines up recordings of one take by their sound |
| `motion` | Motion graphics written as code. See [Motion graphics](./MCP_MOTION.md#motion-graphics) |
| `look` | Draws a look made for one video on a board. See [Looks](./MCP_MOTION.md#looks) |
| `music` | Background music written as code. See [Music](./MCP_MOTION.md#music) |
| `screen_frames` | Full-size frames of a screen recording at exact times. See [Screen inspection](./SCREEN_INSPECTION.md) |
| `screen_changes` | When the screen changed, and by how much. See [Screen inspection](./SCREEN_INSPECTION.md) |
| `screen_privacy` | Finds emails, file paths and names on screen. See [Screen inspection](./SCREEN_INSPECTION.md) |
| `screen_watch` | A sheet of timestamped stills, with each part's loudness. See [Screen inspection](./SCREEN_INSPECTION.md) |
| `screen_normalize` | Gives an uneven recording a constant frame rate. See [Screen rendering](./SCREEN_RENDER.md) |
| `screen_render` | A camera, masks and marks over a screen recording. See [Screen rendering](./SCREEN_RENDER.md) |
| `guide` | A playbook for one kind of video or job, from [`plugin/`](../plugin/README.md) |
| `status` | Whether mockingbird is ready, and what's missing |
| `dictionary_list` | The names and jargon mockingbird spells a particular way |
| `dictionary_add` | Teaches it another one |

- **Progress.** A call with a `progressToken` gets `notifications/progress`.
  `render` counts from 0 to 1, and `transcribe` in seconds of sound heard. A
  call that waits for another video on the computer to finish says so, with no
  `total`, at once and every 30 seconds, and says when it starts
  ([Render pipeline](./RENDER.md)).
- **`status`** says what's wrong in three fields: `transcriptionModelError`,
  `chromeMissing` and `whisperServerError`. `whisperServerPending` means
  whisper-server was only slow to answer; `mockingbird doctor` waits longer.
- **In a workspace thread** the tools write only in that thread's folder, and
  `edit` and `render` take only its project files. `render` lists only
  `project`, `draft`, `soundOnly`, `captions` and `out` there
  ([WORKSPACE.md](./WORKSPACE.md)).

The four screen inspection tools report the supplied file and pixel coordinate
space. They reject rotation, non-square pixels and unknown geometry. Normalize
first and inspect the normalized file when needed; apply its rectangles only
to that file unless a coordinate transform has been verified.

Measured on an M3 MacBook Pro with the default `large-v3` model: a
27-minute recording took about 4½ minutes, including starting whisper-server.
Some clients cut a tool call off after a time limit. If a long file stops
partway, raise it: `MCP_TOOL_TIMEOUT` (milliseconds) in Claude Code, and
`tool_timeout_sec` under `[mcp_servers.mockingbird]` in Codex's `config.toml`.

## Render options

| Option | What it does |
|---|---|
| `project` | The project file to render |
| `path` | Without a project: the video to cut clips from |
| `out` | Where to save the MP4. Never overwrites a file |
| `draft` | A quick preview at half the size |
| `soundOnly` | A project's sound alone, to check the mix |
| `clips` | The stretches to keep, in order: `from`, `to` |
| `clips`: `focus`, `zoom` | The point to keep in frame, and the punch-in |
| `clips`: `fit`, `background` | `"contain"` shows the whole picture, on that colour, in place of a crop |
| `clips`: `effects` | [Effects](#effects) on that clip |
| `vertical` | Crops to 9:16 round each clip's focus |
| `split` | Two areas of the source, one above the other, in 9:16 |
| `captions` | SRT timed to the finished video, drawn on the picture |
| `captionsY` | How far down the captions sit |
| `captionStyle` | A preset (`classic`, `subtitle`, `creator`, `pill`), or its fields changed |
| `texts` | More text, such as a title: `text`, `from`, `to`, `y` |
| `inserts` | Pictures or video over the cut: `path`, `from`, `to` |
| `inserts`: `box` | Makes one a picture in the picture; its `path` moves it |
| `inserts`: `blend` | How it mixes with the picture under it |
| `inserts`: `effects` | [Effects](#effects) on it alone, such as a green screen |
| `adjust` | Effects on everything under the text, `from` one moment `to` another |
| `audio` | Music and sound effects: `path`, `at`, `volume`, `loop`, `duck` |
| `ducking` | How far and how fast `duck` sounds drop under speech |

When the captions can't be drawn, the video gets a subtitle track instead, with
an `.srt` beside it, one cue a word.

Every `from` and `to` is in seconds: of the source for `clips`, of the finished video for `texts`, `inserts` and `adjust`. A clip missing either says which, as `clips[1] has no \`from\``. With `project`, only `out`, `draft`, `soundOnly` and `captions` apply: the project holds the rest, so `render` refuses any other option given with it and names them (#360). `captions` given with a project is drawn in place of the captions its words would make; the workspace's frame of one moment uses it to show the whole caption line (#635). It's ignored with `soundOnly`, and a `captions` that isn't a string is refused.

A result ends with what `render` chose that nobody told it to, on one line, each with the field that changes it (#977): ``Defaults used: captions in Inter with the spoken word yellow (`captions.style`), at 0.7 of the height (`captions.y`); clip c1 cropped to the middle to fill 1080x1920, losing 68% of the picture (`focus`, or `fit`); sound aimed at -14 LUFS (`loudness`).`` It also says when punctuation came off caption words, when a text with no `y` lies on the captions, and which files were HDR and made SDR. A field that was set isn't said back, and with nothing to say there's no line.

The sound comes out at −14 LUFS (within about half a dB), the loudness Shorts, Reels, TikTok and YouTube play at, with peaks under −1.5 dBTP, so a quiet phone recording doesn't sound weak next to everything else in the feed. A project can set another [`loudness`](./MCP_PROJECTS.md), or none. The sound is measured, measured again through the peak limiter, and the gain corrected once; a single pass of ffmpeg's `loudnorm` fell 1 to 2 dB short on quiet recordings with loud peaks (#127). The gain stops at +30 dB, so a recording quieter than −44 LUFS comes out under −14, and silence is left as it is. The result gives the loudness measured and reached (`sound -28.0 LUFS, brought to -14.0 LUFS`, or `sound left at -28.0 LUFS` with `loudness` off), and says `gain clamped at +30 dB` when the cap held it short (#359).

## Projects

A project file holds one edit between calls, and `edit` changes it: see [MCP_PROJECTS.md](./MCP_PROJECTS.md).

## Making a short

The server also offers one prompt, `make_short`, which a client lists next to
its own commands (in Claude Code: `/mcp__mockingbird__make_short <path>`).
It points the client's model at `guide("viral-short")`.

For the editing itself (hooks, pacing, captions, b-roll, sound), `guide`
has optional pages. The server's instructions, sent when a client connects, say
in at most 150 words what the tools do, how the agent can check its own work and
that a final render with graphics needs the user's yes. Claude Code can load the same playbooks as
skills by installing the plugin in [`plugin/`](../plugin/README.md); then it
doesn't need `guide`.

mockingbird makes none of those choices. It transcribes and runs ffmpeg; which
moments are worth keeping, where to zoom, and what the captions say are up to
the client.

Captions are drawn onto the picture: white bold text with a black outline,
centred a little below the middle (or at `captionsY`), wrapped to fit, with
words marked `*like this*` in yellow, unless `captionStyle` picks another
look. In a tall video the text is 7.5% of
the width, as Shorts captions are; in a wide one it's 5% of the height and
wraps at 60% of the width, as subtitles do, clear of a webcam in a corner. mockingbird draws each cue
as an image in the same pinned headless Chrome as `motion` (the style's
pinned font, an outline under it, as HTML), and ffmpeg lays it over the
video, so this works with Homebrew's `ffmpeg`, which has no libass, and
looks the same on every OS. Emoji and non-Latin scripts come out as Chrome
draws them; a word too long for a line breaks between characters. Each
render starts Chrome once for all its captions, about 0.3 s. If the images
can't be drawn, or Chrome isn't pulled (`mockingbird models pull chrome`), `render` falls back to ffmpeg's `subtitles` filter
when your ffmpeg has libass (at `captionsY` too, and over any inserts), and otherwise to a subtitle track plus an `.srt`
beside the video, which an editor such as CapCut can burn in. Either way, the result says why
Chrome couldn't draw them (#357).

On an M3, `render` took 1.3 seconds, including starting the server, to make a
9.5-second 1080x1920 short from two clips of a 1080p video. A 10-second split
short from a 60 fps screen recording, with word-by-word captions, a title, a
picture insert, ducked music and a sound effect, took 2.8 seconds; 9 seconds
cut from a 4K HEVC phone video took 11.5. `captions` for five clips took about
5 seconds, most of it starting whisper-server.

## Effects

Effects come from one catalog, not a tool each, so it can grow without
filling the agent's context with tool descriptions. `effects` lists it.
Put them on a project's clip with `edit`, `{op: "set", id: "c1", effects:
[{name: "color", exposure: 0.5}, {name: "denoise", amount: 0.6, floor:
-45}]}`, or on `render`'s `clips`. They apply in order, after the clip's
framing, and a clip with effects is always encoded, never stream-copied.

| Effect | On | Settings |
|---|---|---|
| `grade` | picture | the whole grade in one baked LUT: `input` (a camera's log), exposure, temperature, tint, lift/gamma/gain/offset, contrast, curves, saturation, a look and its mix; see [COLOUR.md](./COLOUR.md) |
| `color` | picture | `exposure` (stops, −3 to 3), `contrast`, `saturation`, `gamma`, `temperature` (kelvin) |
| `lut` | picture | `file`, a `.cube` 3D LUT, at full strength |
| `vignette` | picture | `amount` |
| `sharpen` | picture | `amount` |
| `blur` | picture | `radius` |
| `gain` | sound | `db`, −30 to 30: raise or lower the clip's sound; a project's `level` sets it per source (#265) |
| `denoise` | sound | `amount` (0 to 1: the reduction `afftdn` makes, 12 dB at 0 to 40 dB at 1), and `floor`: where the noise sits in dBFS, from `audio_stats` on the source |
| `highpass` | sound | `frequency` (80 Hz suits speech) |
| `compress` | sound | `threshold` (dB), `ratio`, `attack` (ms, default 10), `release` (ms, default 150) |
| `deess` | sound | `amount` |
| `chromakey` | picture | `color` (`#00ff00`), `similarity`, `blend`, `spill`; put it on an insert so the cut shows through |
| `stabilize` | picture | `strength`, `zoom` (default 0.05: crops in 5%, or the moving edges show as doubled lines; 0 keeps the whole picture); ffmpeg's `deshake` |
| `crop` | picture | `left`, `right`, `top`, `bottom`, each 0–0.5; on an insert the cut shows through |
| `freeze` | picture | holds the clip's first frame for its length while the sound plays on |
| `reverse` | picture and sound | plays the clip backwards. It's held in memory, so one longer than there's room for is refused: with 16 GB that's about 50 s at 1080p and 8 at 4K |
| `interpolate` | picture | smooth slow motion: new in-between frames in place of repeats. It's slow: 4 s at 720p took 9.5 s to render, not 0.7. At 4K it takes a computer with 16 GB or more, and it's refused where there isn't the memory |

Any picture effect except `interpolate` (whose new frames are made for the whole clip) takes a `mask` to apply it to part of the frame only:
`{shape: "rect" | "ellipse" | "polygon", x, y, w, h, feather, invert, end}`.
Sizes are 0–1 of the picture, a polygon has `points: [[x, y], ...]`,
`feather` softens the edge (0–0.5 of the width), and `end: {x, y, w, h}`
moves a rectangle or ellipse there over the clip, e.g. a blur that follows a
face across the shot. Or give a rectangle or ellipse a `path`, the points
`track` returns, and it follows them instead. The mask is drawn per frame, so a masked effect costs
more: 6 s at 1280x720 rendered in 7 to 8 s, against under a second without.

`{shape: "subject"}` is the person in the frame instead of a shape (#260),
found on every frame by MODNet ([MODELS.md §10](./MODELS.md#10-subject-masks--modnet)),
which `mockingbird models pull modnet` fetches first. With `invert: true` a
`blur` or a `color` lands on everything but them: a blurred background
behind a talking head. Only a clip's effects take it. Before the graph, render
writes the clip's stretch as a grey video to `~/.mockingbird/cache/masks/`,
and the graph reads it back through the clip's own speed, crop and moves, so
it stays on the person in a vertical crop or a punch-in. `feather` softens
its edge. Without MODNet, render says to pull it and stops.

A page can use the same matte (#976). `track` with `matte`, a new file whose
name ends in `-matte.mp4`, writes the person from `from` to `to`, white on
black, in place of following a box: an H.264 MP4 the size of the picture, at
its frame rate, every frame a keyframe so a page's `<video>` can seek. Make it
from the video the page is drawn over, so the two line up. The
[behind](../plugin/skills/motion-graphics/recipes/behind.html) recipe draws
type behind a speaker with it. In a workspace thread it goes in the thread's
folder, beside the page, and isn't listed with the renders. It takes up to two
minutes of video a call, at about 0.2 to 0.3 s a frame on an M3.

Inserts take `box: {x, y, w, h}` (a picture in the picture; give it
`track`'s points as `path` and it moves with a subject, a title that follows
someone across the shot), `blend`
(`screen`, `multiply`, `overlay`, `softlight`, `lighten`, `darken`,
`addition` or `difference`, whole frame only), `effects`, and in a project
`moves` like a clip's (a Ken Burns pan over a still). A green-screen clip
keys over the cut as an insert with `effects: [{name: "chromakey"}]`. An insert with `trimmed`, its start hidden by a trim of its clip's start, plays from that many seconds into its video, page or `moves` (#645). A page still steps through every frame before that point, unseen, since what it draws can depend on all of them, but only the frames shown are captured, so a Review still late in a long page draws in seconds (#649). A page insert in a project is given what `motion` gives a page (#974): it may read the project's `footage/` and `assets/`, and `mockingbird.cues` holds the captions on screen during it, timed from its start. A project has cues when its `captions` are set; `captions: {draw: false}` makes them and leaves the drawing to the page. The page is drawn again when a library file it read changes, and for a corrected word only if it read the cues. A page that sets `mockingbird.drawVideo = true` gets the picture under it as `m.video`, so it can be an effect on the footage, and the clips can still be trimmed (#978).

An adjustment layer, `{op: "add", type: "adjust", from, to, clip?, effects}`
in a project or `render`'s `adjust: [{from, to, effects}]`, puts its effects
on everything under the text (the clips and the inserts) for its stretch:
one grade over a whole section, or a masked blur over it.

`scopes` measures a picture the way a colourist reads the scopes: mean luma
and its 5th to 95th percentile, the share of pixels in the shadows, mids and
highlights, crushed blacks and clipped whites, mean saturation, and how far
skin-coloured pixels sit from the skin-tone line. With `targets: true` each
number comes with what a graded talking head usually shows. The agent
grades by measuring: `scopes`, an effect, render, `scopes` again, then
`frames` to look. The `color-grade` playbook sets out the steps, and the
reviewer fails a render on colour. Its five looks (`.cube` files) stay for
projects that use them.

Measured on 8 s of a portrait talking head darkened 1.5 stops: `scopes`
read mean luma 0.16, every pixel in the shadows and saturation 0.04 (the
original: 0.44 and 0.12). `color` with exposure +1.5 brought it to 0.30;
+2 overshot to 0.64 with 3.2% clipped; +1.7 and saturation 1.4 came out at
mean 0.51, 95th percentile 0.80, nothing clipped, saturation 0.18 and skin
1° off the line. On clean speech with pink noise and a 50 Hz hum added,
`highpass` and `denoise` (floor −47) lowered the noise floor of the levelled
render from −41.9 to −47.4 dBFS, and Whisper still heard every word.

### Reading a project's colour

`color_read` is for an agent to look before it grades. It writes nothing but
pictures, in a temporary folder or the thread's own.

**With a `project` alone it shows the footage.** The reply has a strip of every
shot in the order of the cut, numbered, 24 to a sheet at most, and a still of
each different picture, 1280 pixels on its long side with nothing drawn on it. A
line for each shot has its grade now, the light as the engine reads it, how many
stops darker or lighter than most clips it came
([COLOUR_FILM.md](./COLOUR_FILM.md#2-how-a-project-is-graded) has the clips), its tones,
faces, how much is burnt out or black, and its first words if they've been
transcribed. A line for each file has the camera and when it was filmed, if the
file says; where it was filmed is never read. Pictures go in the reply until it
holds 700 kB of them, and the rest are files whose paths it gives: `clips`, a
list of ids, brings those clips' stills. `camera: true` shows what the camera
made, before any grade.

**With `things` it measures them.** Each is something seen in a still, by where
it is, 0 to 1 across and down:

```json
{ "project": "/videos/trip.json", "things": [
  { "name": "wall", "clip": "c1", "x": 0.62, "y": 0.3, "is": "white" },
  { "name": "wall", "clip": "c4", "x": 0.2, "y": 0.41, "is": "white" },
  { "name": "logo", "clip": "c4", "x": 0.8, "y": 0.1, "is": "#e4002b" }
] }
```

| `is` | What comes back, in the camera's picture and, once something has changed it, as it is now |
|---|---|
| `white` or `grey` | how far off neutral it is, in stops, such as `{"blue":0.43}`, and its brightness |
| a colour, `#rrggbb` | how far off that colour it is (ΔE2000), and in what way; a pale one, its cast too |
| left out | its colour |

A thing with the same name in two clips is compared between them. White and grey
things in one clip that read alike are named together, with their middle reading,
and the rest apart: what a camera did is on all of them, so an odd one has a tint
of its own or stands in another light. A reading that
can't be trusted says why beside it: burnt out, nearly black, or more than one
colour in the square. One that's `uneven`, with both light and dark in the square,
has a rough brightness and as good a cast as any. A camera's curve hides colour near white, and the camera's
reading has it put back, so that it can be given to `cast` as it is
([how much](./COLOUR_FILM.md#a-cameras-roll-off)). A white thing with a channel at 0.9 or more says it
can be a third off, and from 0.95 that it says nothing sure: a grey thing, or a white
one in less light, says more. The square is a fortieth of the picture's width,
and a crop of each comes back with it outlined, to see that it's the thing meant.
`at` reads another moment, in seconds of the file.

A clip isn't shown if it's a motion page, is keyed or blended over the cut, or
can't be read; the reply says which and why.

### Colour notes

`color_notes` keeps what the user says about colour for every later video, in `data.db` ([DATABASE.md](./DATABASE.md#4-colour_note)). With nothing given it lists the notes. `said` keeps a fact, in 1 to 160 characters, 12 at most. `said` with `project` and `clip` keeps a grade they liked: its film, finishing and look, never the camera's part, the light or a measurement. `remove` forgets one by its number, only when the user asks. **The user is asked first**, through their app, with the exact words. A no or a cancelled question keeps nothing, and a no also forgets the same words if an agent had kept them unconfirmed. With an app that can't ask, or `MOCKINGBIRD_LOOK_CONFIRM=off`, the note is kept as `an agent wrote down, unconfirmed`, and the agent is told to give the user its words and number. Confirmed words ask nothing again, unless the liked grade has changed; if the app can't ask then, the call is refused and the note stays.

**They're read** in `color_read` of a whole project, after the mood, and first in `color_grade` of one, as `colour_notes`: every fact, the newest three liked grades, and how many older ones there are. A call with `clips`, `things`, `places` or `white` doesn't have them. If `data.db` can't be read, one line says so and the rest is as usual.

### HDR sources

Phones record HDR by default: an iPhone writes HEVC, 10-bit, BT.2020, with
the HLG transfer. Encoded as 8-bit SDR without a conversion, that picture
comes out flat and grey, and grading can't bring it back (#252). So
`render`, `frames` and `scopes` read each source's transfer, and an HLG or
PQ picture is converted before anything else touches it: BT.2020 YUV to
RGB, a 3D LUT, then BT.709 YUV, with the frames labelled BT.709 so every
encode after tags the file SDR. That covers a render's video `inserts` as
well as its clips. In an edit that mixes HDR and SDR sources, the SDR clips
are labelled BT.709 too, so the file is tagged whichever clip comes first. A
BT.601 one is made BT.709 (#1080). An SDR-only render keeps its source's tags,
untagged or not, unless something in it has a `grade`, or it has a clip with no tag,
doesn't start with a BT.601 one, and has an insert, captions, texts or a tagged clip
too (#1138, #1212): then it's BT.709. The parts of an untagged SD file left alone keep
their values, but a player that would have guessed BT.601 for a file with no tag now
shows them as BT.709, a little different.

`motion` converts an HDR `path` the same way before the page sees it or it's
drawn under, and tags its output BT.709, a transparent `alpha` page included.

The LUT is made by mockingbird (`apps/daemon/src/inspect/hdr.ts`), since Homebrew's
ffmpeg has neither zscale nor libplacebo and every ffmpeg has `lut3d`. It
takes the signal to display light (HLG's OOTF for a 1000-nit display, or
PQ's EOTF), puts HDR's reference white (203 nits) at SDR display light 0.56,
moves BT.2020's primaries to BT.709's, rolls the brightness off above 0.5
with the hue kept, pulls out-of-gamut colours toward their grey, and
encodes for gamma 2.4. It's written once to the temp folder under a name
taken from its contents, so a changed conversion never reuses an old file.

HDR in Display P3 is brought to BT.2020 first, in light, so it has the same
colours as the same picture in BT.2020 (#1244). Its YUV is read by the matrix
the file names, since macOS writes BT.709's.

Measured on a 59 s vlog from 11 iPhone HLG clips, the render before the
motion pass: it was tagged HLG/BT.2020 in an 8-bit SDR file, with mean luma
0.52, saturation 0.11 and skin 8.4° off the skin-tone line. Now it's tagged
BT.709, with mean luma 0.50, nothing clipped, saturation 0.14 and skin 0.8°
off. The conversion costs time: the same render took 38–40 s, against
23–24 s without it. An SDR source doesn't go through it.

## Exporting to an editor

`export(project)` saves the project beside it as `<name>.fcpxml` (FCPXML
1.10: Final Cut Pro, and DaVinci Resolve or Premiere, which import it) and
`<name>.otio` (OpenTimelineIO, which Resolve imports, and Premiere and Avid
through OTIO's adapters). `format` picks one, and `out` picks a folder.
The export carries:

- the clips, with their source times and transitions, each transition split
  by whole frames around its cut;
- inserts on video tracks above the clips, from where a trim left them;
- texts, as Basic Title titles in FCPXML and markers in OTIO;
- sounds on their own audio tracks, with their volume in FCPXML (OTIO has
  no standard gain, so its export lists the volumes as left out).

What an editor can't take this way is listed in the reply, so it can be
redone there. Before choosing a format, these are what to rebuild after
either export: effects (grades, keys, masks), adjustment layers, framing
(focus, zoom, moves), split screens, inserts' boxes, blend modes and moves
(they come in full frame), generated music beds, the word captions and
ducking. FCPXML also leaves out speed changes and J and L cuts, which OTIO
keeps; OTIO leaves out sound volumes, and a transition with no room for it
in the clips beside it (picture or sound) comes in as a cut. The reply names
a file a clip or insert runs past the end of, and by how much (#651), counting the handle a written
transition reads past the clip before it (#658).

Checked on a three-clip project with a dissolve, a 2x clip with a J cut, two
titles, an insert and a sound: OpenTimelineIO 0.18.1 read the `.otio`, and
its FCPXML adapter read the `.fcpxml`. Every track came to the cut's 4.5 s.
It isn't tested in Final Cut or Resolve yet, since neither is on the build
machine.

## Measuring sound

`audio_stats` gives an agent numbers in place of listening. On a file, or
one stretch of it with `from` and `to`, it reports the following. A file with
no sound is refused by name, as `transcribe`, `pauses` and `sync` refuse it.

- **Loudness** from ffmpeg's `ebur128`: integrated LUFS (platforms play
  everything at about −14), loudness range, true peak (above −1 dBTP a
  platform's encoder may clip it) and sample peak (at full scale, it's
  clipped).
- **Noise floor**, the level of the quietest tenth of 400 ms windows. Under
  −60 dBFS is clean; hiss, hum and room tone raise it.
- **Speech and the rest**, with Silero finding the speech (its padded
  segments merged, so no sample counts twice): how much of it is
  speech and at what level, the level between phrases and how far under the
  voice that is, and how much of the energy between phrases is in 1 to
  4 kHz, the band speech needs. Music under speech usually sits 18 to 24 dB
  under the voice. Between phrases is where music isn't ducked, so the real
  gap under words is at least this big. Without the VAD model this part is
  left out.
- **The beat**: tempo, how far apart beats are and where the first one is,
  when there's a steady one, from the autocorrelation of onset strength.
  Speech over music hides its beat, so measure the music file itself. One
  tempo for the whole track: a track that speeds up or slows down gets the
  average. Past five minutes it reads the five with the most sound
  that isn't speech, a minute apart, and says which: a whole hour held the engine for 8 seconds
  (#938).
- **Sections**, where the level changes by 4 dB or more for at least 4
  seconds on both sides: music dropping out, a chorus starting. In a file
  that's mostly speech the level follows the speaker, so they're left out
  there; measure the music file.

On a 13.5 s file of speech with a 96 BPM kick mixed 20 dB under it, it
reported 19.1 dB under the voice; on the kick alone, 96.0 BPM and clipping.

## Which sound, and when

- **The first sound track** is the one every tool reads and `render` plays
  (#880): in a recording with the microphone and the desktop apart, or an
  iPhone's spatial audio, the others aren't heard, whichever is flagged
  default. A file with more than one says so (#1100): `transcribe`, `pauses`,
  `measure`, `audio_stats`, `sync` and `render` end their answer with how many
  it has, that the first is used, whether that one is silent (nothing over
  -60 dBFS) and how to make a copy with another.
- **Times are the file's own** (#879). Sound that starts after the picture,
  or stops for a while in the middle, has silence there in `transcribe`,
  `captions`, `sync`, `pauses`, `audio_stats`, `render` and a music file,
  so a word's time is where the picture has it. A looped music file has it
  once, before the first time round (#1117), and a hole in its middle each time
  round, so every round is as long as the file's sound (#1142). Gaps of 20 ms or less are closed
  up. A recorder's clock that's a little off its sound, up to about 0.2%, leaves
  no silence: the sound is stretched or squeezed over it, by as little (#1140).
  Nothing is ever cut to make timestamps fit. Where the
  sound starts first, a clip from before the picture holds its first frame.
  `audio_stats` leaves a second or more with no sound at all out of the noise
  floor and the level between phrases. For a range with no sound in it,
  `pauses` gives the pause and `audio_stats` says it's silent (#1122).

## Motion graphics

`motion`, `look` and `music` are in [MCP_MOTION.md](./MCP_MOTION.md): [motion graphics](./MCP_MOTION.md#motion-graphics), [looks](./MCP_MOTION.md#looks) and [music](./MCP_MOTION.md#music).

## Without MCP

An agent with a shell can run `mockingbird transcribe <file>` (with
`--words`, `--from` and `--to`, the same as the tool), `mockingbird
dictionary` and `mockingbird color-notes`. The rest of the tools are MCP only for now.
