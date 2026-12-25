# mockingbird for AI clients (MCP)

`mockingbird mcp` gives an AI agent, such as Claude Code, Codex, Cursor or
Gemini CLI, mockingbird's video editing tools: transcription with word times,
stills, word-by-word captions, cutting and framing, motion graphics, and a
dictionary of names. Ask your agent to "cut three shorts from this talk", and
it reads the footage with these tools on your computer, decides the edit with
its own model, and renders it here.

## Where your text goes

mockingbird itself still calls no model in the cloud, and `mockingbird mcp` opens no port. The
server talks to the client over stdin and stdout only (tools, prompts, progress notifications for a call that sends a `progressToken`, an elicitation question when an edit approves or skips a look or a final render needs the user's yes, and `notifications/cancelled`, which stops a call: a cancelled `render`, `motion`, `transcribe`, `scenes`, `pauses`, `frames`, `audio_stats`, `sync`, `track`, `scopes`, `color_match` or `color_lut` has its ffmpeg, Chrome and whisper-server killed and its VAD scan stopped, cleans up as on any failure and gets no reply; SIGTERM cancels every call the same way before the server exits, which is how the workspace stops it; a server killed outright (SIGKILL) has its programs killed too, by a small shell beside each one; a client that only closes stdin still gets its answers), and it runs only while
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

| Tool | What it does |
|---|---|
| `transcribe(path, from, to, words, model, language)` | An audio or video file (anything ffmpeg reads: m4a, mp3, wav, mp4, mov, mkv) as text, in lines timestamped `[mm:ss]`, with names fixed from your dictionary (a `heard => term` entry first, then anything that sounds like a term). Each call starts its own whisper-server, so two can run at once. The client's model does any cleanup or summarising. `from` and `to` (seconds) take one stretch of the file. `words: true` gives one line per word with its start and end, `[01:23.48-01:23.71] Catppuccin`, to cut a clip on; names are fixed there as in the lines, and a name misheard as two words is one word, from the first one's start to the last one's end (#885). With an English-only model (`.en`), whatever first hears words with it (this, `captions`, a word cut, `render`) opens its result with a note, once for each file while the server runs: with `language` set to another language, not to cut on the words or caption with them, as they're made up; on `auto`, that the model can't tell when another language is spoken (#884). One call prints at most 400 words, stops hearing there, and ends with the `from` (and the `to` it was given) to call again with for the rest (#353). `model` (a file in `models/`) and `language` (a Whisper code, or `auto`) pick the model and language for this call only; given neither, with the language on `auto` and a model mapped to a language (`models use --language`), it detects the language from speech at the start, middle and end, goes with the one heard most and uses that model (`MOCKINGBIRD_ASR_MODEL` in the server's environment turns detection off; see [MODELS.md §5](MODELS.md#5-choosing-a-model)). The first line then names the language and model; left on `auto` with no map, it names every language heard, with minutes. More than one language, or samples that disagreed, and the result opens with a caution: don't cut on it, call again with `language` and `model`. Speech goes to Whisper at most 5 minutes at a time, cut at the quietest 100 ms before the limit; a piece whisper-server doesn't answer within a minute plus five times its length fails the call, naming the stretch. A call with a `progressToken` gets `notifications/progress` after each piece, in seconds of audio heard (#320). It also gives the word count and words a minute over the stretch heard, pauses included: a reference's speaking pace for style-match. |
| `transcribe(project, words, model, language, silence)` | The words in a project's cut, clip by clip, each line at its time in the finished video, with the words fixed by hand (`fix_word`) as fixed: the edit as text, to choose what `cut_words` cuts. `words: true` gives one word a line, a tab between its time in the finished video, its clip, the seconds into that clip it's said at (its middle, as `fix_word`'s `clip` and `at`; below 0 for a word a J cut says before its clip's picture) and the word, its clip the one whose sound says it, as captions show it; the workspace reads it to fix a word by hand (#408). `model`, `language` and `silence` are kept on the project as its `transcription`, so `cut_words`, `captions` and `render` hear the same words; in a workspace thread they're saved only on that thread's own project files (#400), and reading any project's words is allowed. `from` and `to` go with a `path`, and are refused here. With a `progressToken`, progress counts the seconds of the cut heard, those already in the word cache as done. See [Text-based editing](./MCP_PROJECTS.md#text-based-editing). |
| `effects` | The effects catalog: each effect's name, whether it's on the picture or the sound, and its settings with ranges and defaults; see [Effects](#effects). |
| `export(project, format, out)` | A project as FCPXML 1.10 and OpenTimelineIO, to finish the cut in Final Cut, Resolve or Premiere; see [Exporting to an editor](#exporting-to-an-editor). |
| `track(path, from, to, box)` | Follows a box through a video by template matching on frames shrunk to 320 wide: its top left over time, five points a second, to give a mask as its `path` so a blur or a grade stays on a moving face, plate or logo. A test pattern moving across a busy 1280x720 background was followed for 6 s in 0.38 s, at most 4.4 px off. `worst` under about 0.5 means it was lost. A call follows up to two minutes: give `to` no later than `from` + 120 s (or the end of the video), since a longer window is refused. Every frame is kept at 320 wide while it runs, so track a long take a shot at a time. |
| `sync(paths, window)` | Lines up recordings of one take (cameras, a separate recorder) by their sound: each file's offset against the first, for a multicam edit. Two cameras offset by 1.234 s, with different mic tone, gain and room noise, came out at 1.234 s (0.0 ms off) in 0.44 s. It compares the first `window` seconds (default 120, up to 1200) and finds offsets up to half of that, so recordings started further apart need a longer window. |
| `scopes(path, from, to, every, targets, grade, detail, reference, images)` | What a colourist reads off the scopes, as numbers with their units: luma, the histogram's thirds, clipping, saturation, skin's distance from the skin-tone line (skin being the pixels on the YCbCr skin locus, #576), and a `footage` line: log, Rec.709, or can't tell, from the picture's shape ([COLOUR.md §3](./COLOUR.md#3-the-log-inputs), #577); see [Effects](#effects). It prints no targets unless `targets: true`, which adds a graded talking head's usual range beside each number (#349): a night scene or a screen recording isn't held to a face's. An HDR source is measured after it's brought to SDR, as `render` will show it. `grade` measures it through a grade first ([COLOUR.md](./COLOUR.md)). `detail: true` adds each channel's 1st and 99th percentile (the blacks' and whites' tint), each zone's Oklab means and 12 hue sectors' mean chroma; `reference: {path, from, to}` adds the clip against that reference in words ("shadows: 11° greener and 0.012 less chroma than the reference") and the distance in JNDs; `images: true` writes a waveform, RGB parade, vectorscope with the skin line and histogram as PNGs and lists their paths (#564). |
| `color_grade(project, clips, film, light, white, strength, relight, clip, base)` | Grades a project's footage in one call and saves it as one edit ([COLOUR_FILM.md](./COLOUR_FILM.md)), or one `clip` without saving. Returns `sheets` of numbered pairs, each clip before and after, for the agent to judge, and `scenes`: the clips in each, what was measured, and `doubts`, what the numbers can't settle with the setting that would. `film` is `natural` (default), `warm`, `moody`, `crisp`, `all` (the four side by side, nothing saved) or `off` (only the camera's faults). `light` or `white` says what colour the light is, `relight` lights people in shade, `strength` takes some back; each clip remembers all four for the next grade, until told otherwise. Screens, drawings and grades somebody made by hand are left alone and listed, unless `clips` names them. |
| `color_match(reference, clip, base, mode, strength, skinLock, contentTolerance, smoothness)` | A reference's look on a clip: the clip's new `grade` as the `effect` to send with `edit`'s `set` (nothing is saved), the match's LUT in the library, `residual`, `confidence`, `checks`, `notes` (what was left out and why: tone between log and Rec.709, the colour transfer's strength, #574) and `before`/`after` in words; see [COLOUR.md §8](./COLOUR.md#8-reference-match), [COLOUR_MATCH.md](./COLOUR_MATCH.md) and [§10](./COLOUR.md#10-the-lut-library-and-interchange-files) (#561, #565). |
| `color_lut(op, path, name, grade, format, size, force, level)` | The LUT library and colour files: `list`; `import` a `.cube` (1D shaper, `DOMAIN_MIN/MAX`), `.3dl` or Hald CLUT image as a 33-point `.cube`, or a `.cdl`/`.cc`/`.ccc`/EDL CDL as `cdl*` settings; `export` a grade as a `.cube` or a CDL (refused if it sets more than a CDL holds, unless `force`); `hald` writes the identity image to grade elsewhere. See [COLOUR.md §10](./COLOUR.md#10-the-lut-library-and-interchange-files) (#565). |
| `screen_frames(path, outDir, times)` | Full-resolution frames displayed at exact playback times, including held variable-rate frames. Returns requested time and selected source PTS. In a workspace thread, `outDir` must be in the thread (#472). See [Screen inspection](SCREEN_INSPECTION.md). |
| `screen_changes(path, from, to, every, threshold)` | Sampled RGB screen-change events, with timestamps and scores. These are changes, not detected clicks. `belowThreshold` counts the changes under `threshold` that were left out, so an empty list isn't read as a still screen. Too many samples fails with the smallest `every` that fits (#355). See [Screen inspection](SCREEN_INSPECTION.md). |
| `screen_privacy(path, from, to, every, names)` | Local optional OCR for email, file-path and supplied-name rows. Returns input-pixel rectangles and sampled coverage, not privacy clearance. See [Screen inspection](SCREEN_INSPECTION.md). |
| `screen_watch(path, out, from, to, every, columns)` | Timestamped contact sheet plus section loudness, with explicit silence and no-audio states. In a workspace thread, `out` must be in the thread (#472). See [Screen inspection](SCREEN_INSPECTION.md). |
| `screen_normalize(path, out, from, to, fps, speed)` | Rebuild a sparse recording's frame timeline before trimming and changing speed. Creates a constant-rate MP4 for reliable later seeks; `out` can't take a draft's name (`-draft-N`). In a workspace thread, `out` must be in the thread (#472). See [Screen rendering](SCREEN_RENDER.md). |
| `screen_render(path, out, camera, overlays, easing, look, duration, fps)` | A source-pixel camera with anchored masks, blur, spotlights, click markers, boxes and output-pixel text, in the colours and font of `look` (#348). Uses the existing local motion renderer. In a workspace thread, `out` must be in the thread (#457). See [Screen rendering](SCREEN_RENDER.md). |
| `audio_stats(path, from, to)` | What a file's sound measures, since the agent can't listen: see [Measuring sound](#measuring-sound). |
| `scenes(path, from, to, threshold)` | The shot changes in a video, from ffmpeg's `scdet` over frames shrunk to 180 lines: each one's `[mm:ss.cc]` time and how big a change it is (0 to 100), and cuts a minute and seconds a shot. `threshold` (0.5 to 100, default 10) is how big a change counts; below about 0.3 ordinary motion counts too (215 "cuts" in 20 s of moving test pattern at 0.1), so it's refused; 0.5 is the floor to leave headroom over that. At most 100 cuts are listed, the first ones, then the count left out and the `from` to call again with (#355). It finds changes of shot, such as a cut to b-roll, a new slide or another camera, not jump cuts within one shot: in the first minute of the v2 edit, the two cuts that changed the framing scored 5.9 and 7.5, and eight jump cuts scored under 1 or not at all, below ordinary movement. Decoded with the hardware where there's a decoder: a minute of 4K HEVC phone video took 21.6 s, against 165.6 s in software; a 4-minute 1080p60 screen recording took 29.5 s. A cut on the first frame looked at counts, since the scan starts a frame early; a file whose length ffprobe can't tell is scanned over the asked-for range, or to the end without a pace. |
| `frames(path, every, from, to, sheet)` | Stills from a video, one every `every` seconds (default 60), saved to a temp folder, or in a workspace thread to its hidden `.stills/` (#969): no version holds them, the page doesn't list them, and all but the newest 10 calls' are cleared away once an hour old, unless a project file or a page there names them; returns their paths with `[mm:ss]` times, to the hundredth where `every` or `from` isn't a whole second and to the thousandth closer than 0.05 s (`every` goes down to one frame, to see motion, and within 5% of a frame is exactly one, so a call gives each frame once; a call saves at most 200 stills, saying where to call again from. On a variable-rate recording a still is the frame on screen at its time, the one before a gap while it lasts, as `render` shows it), so a client that reads images can see slides and screen shares, or where the speaker is before framing a clip. `from` and `to` (seconds) take one stretch. `sheet: true` draws them all, at most 40, on one JPEG no bigger than 1560 pixels a side, cells in the video's shape and the time under each (#969): `every: 0.08` over a second shows a transition as 12 or 13 stills. The sheet comes back as an MCP image block too, for a client that can't open files, and the text says where the stills are at full size. An HDR source's stills are brought to SDR, as `render` shows it. A file that can be see-through is laid over mid grey, and the answer says so (#997). Stills close together (5 s on 1080p, 1.25 s on 4K) come from one ffmpeg reading the stretch once (a minute of 1080p at `every: 1`: 21.0 s to 0.8 s); further apart, each still is read by seeking to it, so a long 4K phone video takes seconds, not minutes (#326). |
| `captions(path, clips, perCue, lit, upper, maxSeconds, pauseSeconds, model, language)` | Word-by-word captions for the video `render` will make from `clips`, as SRT timed to the finished video: up to `perCue` words a cue (default 3), in capitals if `upper`. With `lit` (default on) the word being said is lit: each word after a cue's first carries its start, as in WebVTT karaoke, `so <00:00:00,320>this <00:00:00,630>is`, and render lights each word from its time to the next's; a cue of one word is written `*like this*`. The page is written once, not again for every word, about half the text at three a cue (#354). A new cue starts at each clip, after a sentence, after a pause of `pauseSeconds` (0.05 to 5, default 0.5), or when its words span `maxSeconds` (0.3 to 10, default 1.2), and a cue stays up into a pause shorter than `pauseSeconds` (#350). Each clip is transcribed with two seconds either side, clips whose padded stretches overlap are transcribed together as one, and a word belongs to the clip its middle falls in. `model` and `language` work as in `transcribe`; detection listens to the opening clips, up to a minute of them, so a silent first clip doesn't stop it. |
| `captions(project)` | The same word-by-word SRT for an `edit` project's cut, timed to its finished video with speed, transitions and J and L cuts, from the word cache with the project's fixed words put in; `perCue`, `lit`, `upper`, `maxSeconds` and `pauseSeconds` default to the project's captions, and work as above when given. Pass it to `motion` as `captions` over the project's render. |
| `pauses(path, from, to, noise, shortest, minPause, margin)` | The pauses in a file's sound (ffmpeg's `silencedetect`, quieter than `noise` dB, default −35, for at least `shortest` s, default 0.25), a `start end length (s)` header with the total, one line each (at most 100, then the count left out and the `from` to call again with; the clips stop there too, #355), then `render`'s `clips` as JSON: what's between pauses of at least `minPause` s (default 0.4), `margin` s (default 0.15) kept into each, a stretch of 0.3 s or less joined to the next. |
| `measure(path)` | A finished video's picture size (WxH), length, integrated loudness and true peak; its cuts come from `scenes`. |
| `edit(project, ops)` | Changes a project file, an edit kept between calls; see [Projects](./MCP_PROJECTS.md#projects). Applies `ops` in order, all of them or none, saves the file, and returns an outline of the cut. Makes the file, and its folders, if they aren't there; with no ops it only reads it. In a workspace thread it takes only that thread's project files, so the project folder's own changes only when the user keeps a version (#400). There it also saves a source's path from the project file's folder (`../../footage/talk.mp4`) when the agent gave it whole, through the thread's folder, another thread's or the project's own, and mends any the file already names that way with a `relink`, fixed words' paths too, so a kept edit never names a thread's folder (#559, #608). |
| `render(project)` or `render(path, clips, …)` | Renders a project, or cuts `clips` out of one video and joins them, into one MP4 with ffmpeg; see [Render options](#render-options). Saves to `out`, or `<name>-render-N.mp4` beside the project (`<name>-short-N.mp4` beside the source), and never overwrites a file. A clip under one frame at the output's rate is refused with a message that names it, which `edit` says too when the project sets `fps` (#837). It refuses an `out` named like a draft (`-draft-N`) unless `draft` is true, since the workspace deletes older drafts (#426). In a workspace thread it renders only that thread's project files, into the thread (#397). `edit` is held the same way, and `screen_render`, `motion`, `look`, `screen_normalize`, `screen_watch` and `screen_frames` write only in the thread (#457, #472); see [WORKSPACE.md](./WORKSPACE.md). An HDR source (HLG or PQ, which phones record by default) is brought to SDR BT.709 first, and a render with one in it is tagged BT.709; see [HDR sources](#hdr-sources). A call with a `progressToken` gets `notifications/progress` out of a total of 1 as ffmpeg encodes, from its `-progress` report against the cut's known length; encoding is the first 0.9, and joining, mixing and levelling the sound the rest (#567). A project's render gives its first 0.1 to hearing its captions' words not yet cached and drawing its overlay pages (it moves as each page's frames are captured), and a project's caption and text lines drawn for the first time take the 0.05 before its encoding (#622). A render that has to make [subject masks](#effects) gives them the first part of its own bar, moving a frame at a time: a mask's frame counts as 16 of the render's, since it takes about that much longer, so a clip masked whole spends 94% there. A cached mask takes none (#743). |
| `motion(script, path, captions, size, duration, fps, out)` | Motion graphics written as code: an HTML page rendered in a pinned headless Chrome; see [Motion graphics](./MCP_MOTION.md#motion-graphics). Saves to `out`, or `<name>-motion-N.mp4` beside the video or script, and never overwrites a file or takes a draft's name (`-draft-N`). In a workspace thread the page and the video stay in the thread (#457). |
| `look(file, page, path, duration, board, size, out)` | Draws a look made for one video on a board: builds the agent's look module, draws a storyboard of `board` (words from the video) in it, and saves the clip and a sheet of twelve stills beside the look. In a workspace thread the look, `page` and `out` stay in the thread (#457). See [Looks](./MCP_MOTION.md#looks). |
| `music(script, duration, out, tempo, key, energy, seed)` | Background music written as code: a generator module played into Web Audio's `OfflineAudioContext` in the pinned headless Chrome, saved as a WAV at −14 LUFS for `render`'s `audio`; see [Music](./MCP_MOTION.md#music). Never overwrites a file. |
| `guide(topic, section?)` | An optional page on one kind of video or job, from [`plugin/`](../plugin/README.md): `brief` (for when the user hasn't said what kind of video it is: it reads the transcript, decides the format and picks the playbook), `product-demo` (product demos and software walkthroughs, including silent recordings in any aspect ratio), `viral-short`, `long-form`, `look`, `hooks`, `retention-editing`, `captions`, `motion-graphics`, `music`, `color-grade` (measure, correct, match the shots, then a free LUT look), `style-match`, `talking-tutorial` (a long talking-head tutorial in an edited creator style: two framings, keywords, card scenes, a face circle over screens), `cocktail` (mixes every style playbook into one video: the best scene for each moment, one look, run as passes), `faceless-tutorial` (a tutorial or explainer in a dark neon style with 3D scenes: screens flying in as cards, neon lists, flying letters, duotone flashes), or `reviewer` (the checks a finished video has to pass). It starts with the folder holding the playbook's scripts, kit and templates. `section` returns only the part under the first heading containing it (case ignored), down to the next heading at that level; a section the playbook doesn't have lists its headings. |
| `status` | Whether mockingbird is ready: the transcription model in use (or, in `transcriptionModelError`, the file it looked for and what to run), the speech detection model, ffmpeg, whisper-server, the Chrome that `motion` renders HTML in (`chromeMissing` names Chrome or each font not downloaded), how many words the dictionary has, `ffmpegTooOld` (set when ffmpeg is older than 7.0, with how to get a newer one), and `oldPlugin`: how to switch when Claude Code still has the mockingbird-studio plugin from before v0.4.2 (#256). `whisperServer` is true only when the one transcribe would run answers `--help` within 10 s; when one is there but won't start (a build for a newer glibc, no execute permission), `whisperServerError` says why. `whisperServerPending` is set instead when it didn't answer in time: it may only be slow on a first start, and `mockingbird doctor` waits up to 60 s for it. |
| `dictionary_list` | Your dictionary: the names, places and jargon mockingbird spells a particular way. |
| `dictionary_add(entry)` | Adds a word, like `mockingbird dictionary add`: `"Catppuccin"`, `"Catppuccin (a colour theme)"`, or `"cat puck => Catppuccin"`. |

The four screen inspection tools report the supplied file and pixel coordinate
space. They reject rotation, non-square pixels and unknown geometry. Normalize
first and inspect the normalized file when needed; apply its rectangles only
to that file unless a coordinate transform has been verified.

Measured on an M3 MacBook Pro with the default `large-v3` model: a
27-minute recording took about 4½ minutes, including starting whisper-server.
Some clients cut a tool call off after a time limit; in Claude Code, raise it
with `MCP_TOOL_TIMEOUT` (milliseconds) if a long file stops partway.

## Render options

| Option | What it does |
|---|---|
| `clips` | `[{ from, to, focus, zoom }]`, in seconds, kept in order. `focus` is the point to keep in frame, `{ x, y }` from 0 to 1 of the source's width and height (default the middle). `zoom` punches in on it, 1 to 4 (default 1); 1.1 to 1.2 on every other jump cut hides the cut. |
| `vertical` | Crops each clip to 9:16 around its focus, at 1080x1920: a project's `size: "1080x1920"`. Every clip is framed the way a project's are (cropped to the picture's shape, scaled, set to the source's frame rate), so the same edit given as parameters or as a project renders the same frames. |
| `split` | `{ top, bottom }`: two areas of the source, each `{ x, y, w, h }` from 0 to 1, each scaled to fill half of a 1080x1920 frame. This is for a screen recording with a webcam in a corner: the screen on top, the webcam below. Clips' focus and zoom don't apply. |
| `captions` | SRT text timed to the finished video (from `captions`, or written by the client), drawn onto the picture. A word written `*like this*` is drawn yellow, and a cue whose words carry their times (`so <00:00:00,320>this`, as `captions` writes it) lights each word in turn (#354). When they can't be drawn, the subtitle track and the .srt beside the video have one cue a word instead, each with its word marked, since other players can't light a word in a cue. |
| `captionsY` | Where the middle of the captions sits, 0 to 1 of the height (default 0.7). Use 0.5 for a split, so they sit on the seam. |
| `captionStyle` | How the captions and texts look (#276): a preset's name, or `{ preset, ...fields }` over one. `classic` (the default) is white Inter 700, a black outline, the spoken word yellow. `subtitle` is for long-form: mixed case, a thin outline and a shadow, about 42 characters a line, no lit word. `creator` is Montserrat 900 in capitals with a thick outline. `pill` puts the spoken word on a yellow pill. Fields: `font` (Inter, Montserrat, Anton, Archivo Black, Bebas Neue, Oswald, Bangers, Space Grotesk, Playfair Display, Charis SIL), `weight`, `upper` (capitals get 0.06 em of tracking unless `tracking` is given), `tracking` (em), `fill`, `stroke`, `active` and `pill` (colours), `outline` (0 to 0.5 of the text height), `shadow`, `maxChars`, `pop` (1 to 1.4: the spoken word that much bigger), `keyword` (the colour of a word written `**like this**`, drawn 15% bigger) and `look` (a motion style's id: its title font, if a caption can use it, and its accent, so an approved look sets the captions with its titles). `creator` pops the spoken word 1.15x with pink keywords; `classic` and `subtitle` don't animate words. A project sets the same thing as `captions.style`. |
| `texts` | `[{ text, from, to, y }]`: more text drawn the same way over a stretch of the finished video, such as a title for the first seconds. |
| `inserts` | `[{ path, from, to }]`: pictures or videos laid over the whole frame for a stretch of the finished video (b-roll) while the speech carries on. They sit under the captions and are scaled to fill. The clear parts of a transparent `.mov` (PNG or ProRes 4444) or `.webm`, from any program, show the video under it. A video's own sound isn't used. |
| `audio` | `[{ path, at, volume, loop, duck }]`: sounds mixed under the speech from `at` seconds in. Music is `loop: true, duck: true` at about 0.15: it repeats to the end and drops while someone speaks (auto-editor's defaults: 85% down once the speech is above 4%, in 100 ms, back up in 500 ms). `volume` is relative to the speech brought to −14 LUFS first, so it means the same on a quiet recording as on a loud one. A sound effect is a path and an `at`. **`ducking`**, `{ threshold, ratio, attack, release }`, is how the `duck` sounds drop under the speech, as ffmpeg's `sidechaincompress` takes them (#345). `threshold` is the speech's level that starts it, 0.000976563 to 1 (default 0.04), `ratio` 1 to 20 (default 8), `attack` the milliseconds to go down (default 100) and `release` to come back (default 500). Any left out keep their default. When a sound ducks, the result says the values it used (`ducked under the speech at threshold 0.04, ratio 8, attack 100 ms, release 500 ms`). |

Every `from` and `to` is in seconds: of the source for `clips`, of the finished video for `texts`, `inserts` and `adjust`. A clip missing either says which, as `clips[1] has no \`from\``. With `project`, only `out`, `draft`, `soundOnly` and `captions` apply: the project holds the rest, so `render` refuses any other option given with it and names them (#360). `captions` given with a project is drawn in place of the captions its words would make; the workspace's frame of one moment uses it to show the whole caption line (#635). It's ignored with `soundOnly`, and a `captions` that isn't a string is refused.

The sound comes out at −14 LUFS (within about half a dB), the loudness Shorts, Reels, TikTok and YouTube play at, with peaks under −1.5 dBTP, so a quiet phone recording doesn't sound weak next to everything else in the feed. The sound is measured, measured again through the peak limiter, and the gain corrected once; a single pass of ffmpeg's `loudnorm` fell 1 to 2 dB short on quiet recordings with loud peaks (#127). The gain stops at +30 dB, so a recording quieter than −44 LUFS comes out under −14, and silence is left as it is. The result gives the loudness measured and reached (`sound -28.0 LUFS, brought to -14.0 LUFS`), and says `gain clamped at +30 dB` when the cap held it short (#359).

## Projects

A project file holds one edit between calls, and `edit` changes it: see [MCP_PROJECTS.md](./MCP_PROJECTS.md).

## Making a short

The server also offers one prompt, `make_short`, which a client lists next to
its own commands (in Claude Code: `/mcp__mockingbird__make_short <path>`). It
tells the client's model how to use the tools together: read the transcript,
pick one to three moments of 15 to 60 seconds, get the word times around each,
cut on word boundaries, make word-by-word captions with `captions`, frame the
speaker with `frames`, and `render`.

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
| `stabilize` | picture | `strength`, `zoom` (default 0.05: crops in 5% to hide the moving edges, which deshake fills by mirroring and which show as doubled lines at the border when not cropped; 0 keeps the whole picture); ffmpeg's `deshake` |
| `crop` | picture | `left`, `right`, `top`, `bottom`, each 0–0.5; on an insert the cut shows through |
| `freeze` | picture | holds the clip's first frame for its length while the sound plays on |
| `reverse` | picture and sound | plays the clip backwards; keep it short, it's held in memory |
| `interpolate` | picture | smooth slow motion: a clip at speed under 1 gets new in-between frames instead of repeats. In a 0.25x clip, repeated frames went from 89 of 118 to 7, but 4 s at 720p took 9.5 s to render instead of 0.7 |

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

Inserts take `box: {x, y, w, h}` (a picture in the picture; give it
`track`'s points as `path` and it moves with a subject, a title that follows
someone across the shot), `blend`
(`screen`, `multiply`, `overlay`, `softlight`, `lighten`, `darken`,
`addition` or `difference`, whole frame only), `effects`, and in a project
`moves` like a clip's (a Ken Burns pan over a still). A green-screen clip
keys over the cut as an insert with `effects: [{name: "chromakey"}]`. An insert with `trimmed`, its start hidden by a trim of its clip's start, plays from that many seconds into its video, page or `moves` (#645). A page still steps through every frame before that point, unseen, since what it draws can depend on all of them, but only the frames shown are captured, so a Review still late in a long page draws in seconds (#649).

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
untagged or not, unless something in it has a `grade`, or an insert is over an edit
that has a clip with no tag and doesn't start with a BT.601 one (#1138): then it's
BT.709. The parts of an untagged SD file that the grade or insert leaves alone keep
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
`--words`, `--from` and `--to`, the same as the tool) and `mockingbird
dictionary`. The rest of the tools are MCP only for now.
