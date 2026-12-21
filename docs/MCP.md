# mockingbird for AI clients (MCP)

`mockingbird mcp` gives an AI agent, such as Claude Code, Codex, Cursor or
Gemini CLI, mockingbird's video editing tools: transcription with word times,
stills, word-by-word captions, cutting and framing, motion graphics, and a
dictionary of names. Ask your agent to "cut three shorts from this talk", and
it reads the footage with these tools on your computer, decides the edit with
its own model, and renders it here.

## Where your text goes

mockingbird itself still calls no model in the cloud, and `mockingbird mcp` opens no port. The
server talks to the client over stdin and stdout only (tools, prompts, progress notifications for a call that sends a `progressToken`, an elicitation question when an edit approves or skips a look, and `notifications/cancelled`, which stops a call: a cancelled `render`, `motion`, `transcribe`, `scenes`, `pauses`, `frames`, `audio_stats`, `sync`, `track`, `scopes`, `color_match` or `color_lut` has its ffmpeg, Chrome and whisper-server killed and its VAD scan stopped, cleans up as on any failure and gets no reply; SIGTERM cancels every call the same way before the server exits, which is how the workspace stops it; a client that only closes stdin still gets its answers), and it runs only while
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

## Tools

| Tool | What it does |
|---|---|
| `transcribe(path, from, to, words, model, language)` | An audio or video file (anything ffmpeg reads: m4a, mp3, wav, mp4, mov, mkv) as text, in lines timestamped `[mm:ss]`, with names fixed from your dictionary (a `heard => term` entry first, then anything that sounds like a term). Each call starts its own whisper-server, so two can run at once. The client's model does any cleanup or summarising. `from` and `to` (seconds) take one stretch of the file. `words: true` gives one line per word with its start and end, `[01:23.48-01:23.71] Catppuccin`, to cut a clip on; names are fixed one word at a time there, so a name misheard as two words stays as heard. One call prints at most 400 words, stops hearing there, and ends with the `from` (and the `to` it was given) to call again with for the rest (#353). `model` (a file in `models/`) and `language` (a Whisper code, or `auto`) pick the model and language for this call only; given neither, with the language on `auto` and a model mapped to a language (`models use --language`), it detects the language from speech at the start, middle and end, goes with the one heard most and uses that model (`MOCKINGBIRD_ASR_MODEL` in the server's environment turns detection off; see [MODELS.md §5](MODELS.md#5-choosing-a-model)). The first line then names the language and model; left on `auto` with no map, it names every language heard, with minutes. More than one language, or samples that disagreed, and the result opens with a caution: don't cut on it, call again with `language` and `model`. Speech goes to Whisper at most 5 minutes at a time, cut at the quietest 100 ms before the limit; a piece whisper-server doesn't answer within a minute plus five times its length fails the call, naming the stretch. A call with a `progressToken` gets `notifications/progress` after each piece, in seconds of audio heard (#320). It also gives the word count and words a minute over the stretch heard, pauses included: a reference's speaking pace for style-match. |
| `transcribe(project, words, model, language, silence)` | The words in a project's cut, clip by clip, each line at its time in the finished video, with the words fixed by hand (`fix_word`) as fixed: the edit as text, to choose what `cut_words` cuts. `words: true` gives one word a line, a tab between its time in the finished video, its clip, the seconds into that clip it's said at (its middle, as `fix_word`'s `clip` and `at`; below 0 for a word a J cut says before its clip's picture) and the word, its clip the one whose sound says it, as captions show it; the workspace reads it to fix a word by hand (#408). `model`, `language` and `silence` are kept on the project as its `transcription`, so `cut_words`, `captions` and `render` hear the same words; in a workspace thread they're saved only on that thread's own project files (#400), and reading any project's words is allowed. With a `progressToken`, progress counts the seconds of the cut heard, those already in the word cache as done. See [Text-based editing](#text-based-editing). |
| `effects` | The effects catalog: each effect's name, whether it's on the picture or the sound, and its settings with ranges and defaults; see [Effects](#effects). |
| `export(project, format, out)` | A project as FCPXML 1.10 and OpenTimelineIO, to finish the cut in Final Cut, Resolve or Premiere; see [Exporting to an editor](#exporting-to-an-editor). |
| `track(path, from, to, box)` | Follows a box through a video by template matching on frames shrunk to 320 wide: its top left over time, five points a second, to give a mask as its `path` so a blur or a grade stays on a moving face, plate or logo. A test pattern moving across a busy 1280x720 background was followed for 6 s in 0.38 s, at most 4.4 px off. `worst` under about 0.5 means it was lost. A call follows up to two minutes: give `to` no later than `from` + 120 s (or the end of the video), since a longer window is refused. Every frame is kept at 320 wide while it runs, so track a long take a shot at a time. |
| `sync(paths, window)` | Lines up recordings of one take (cameras, a separate recorder) by their sound: each file's offset against the first, for a multicam edit. Two cameras offset by 1.234 s, with different mic tone, gain and room noise, came out at 1.234 s (0.0 ms off) in 0.44 s. It compares the first `window` seconds (default 120, up to 1200) and finds offsets up to half of that, so recordings started further apart need a longer window. |
| `scopes(path, from, to, every, targets, grade, detail, reference, images)` | What a colourist reads off the scopes, as numbers with their units: luma, the histogram's thirds, clipping, saturation, skin's distance from the skin-tone line (skin being the pixels on the YCbCr skin locus, #576), and a `footage` line: log, Rec.709, or can't tell, from the picture's shape ([COLOUR.md §3](./COLOUR.md#3-the-log-inputs), #577); see [Effects](#effects). It prints no targets unless `targets: true`, which adds a graded talking head's usual range beside each number (#349): a night scene or a screen recording isn't held to a face's. An HDR source is measured after it's brought to SDR, as `render` will show it. `grade` measures it through a grade first ([COLOUR.md](./COLOUR.md)). `detail: true` adds each channel's 1st and 99th percentile (the blacks' and whites' tint), each zone's Oklab means and 12 hue sectors' mean chroma; `reference: {path, from, to}` adds the clip against that reference in words ("shadows: 11° greener and 0.012 less chroma than the reference") and the distance in JNDs; `images: true` writes a waveform, RGB parade, vectorscope with the skin line and histogram as PNGs and lists their paths (#564). |
| `color_match(reference, clip, base, mode, strength, skinLock, contentTolerance, smoothness)` | A reference's look on a clip: the clip's new `grade` as the `effect` to send with `edit`'s `set` (nothing is saved), the match's LUT in the library, `residual`, `confidence`, `checks`, `notes` (what was left out and why: tone between log and Rec.709, the colour transfer's strength, #574) and `before`/`after` in words; see [COLOUR.md §8](./COLOUR.md#8-reference-match), [COLOUR_MATCH.md](./COLOUR_MATCH.md) and [§10](./COLOUR.md#10-the-lut-library-and-interchange-files) (#561, #565). Without `reference` (or with `null`) it balances the clip as `base` grades it: `effect` is `base` with fitted `temperature`, `tint`, `gainR`/`gainB`, `liftM`, `exposure`, `hueHue` and `saturation` added to it, `strength` taking them back toward `base` (`mode`, `smoothness`, `contentTolerance` and `skinLock` are refused), plus `settings` (what changed from `base`), `footage`, `held_back` (the tone stages, on log or can't-tell footage) and `before`/`after` errors in words ([COLOUR_BALANCE.md](./COLOUR_BALANCE.md), #575). |
| `color_lut(op, path, name, grade, format, size, force, level)` | The LUT library and colour files: `list`; `import` a `.cube` (1D shaper, `DOMAIN_MIN/MAX`), `.3dl` or Hald CLUT image as a 33-point `.cube`, or a `.cdl`/`.cc`/`.ccc`/EDL CDL as `cdl*` settings; `export` a grade as a `.cube` or a CDL (refused if it sets more than a CDL holds, unless `force`); `hald` writes the identity image to grade elsewhere. See [COLOUR.md §10](./COLOUR.md#10-the-lut-library-and-interchange-files) (#565). |
| `screen_frames(path, outDir, times)` | Full-resolution frames displayed at exact playback times, including held variable-rate frames. Returns requested time and selected source PTS. In a workspace thread, `outDir` must be in the thread (#472). See [Screen inspection](SCREEN_INSPECTION.md). |
| `screen_changes(path, from, to, every, threshold)` | Sampled RGB screen-change events, with timestamps and scores. These are changes, not detected clicks. `belowThreshold` counts the changes under `threshold` that were left out, so an empty list isn't read as a still screen. Too many samples fails with the smallest `every` that fits (#355). See [Screen inspection](SCREEN_INSPECTION.md). |
| `screen_privacy(path, from, to, every, names)` | Local optional OCR for email, file-path and supplied-name rows. Returns input-pixel rectangles and sampled coverage, not privacy clearance. See [Screen inspection](SCREEN_INSPECTION.md). |
| `screen_watch(path, out, from, to, every, columns)` | Timestamped contact sheet plus section loudness, with explicit silence and no-audio states. In a workspace thread, `out` must be in the thread (#472). See [Screen inspection](SCREEN_INSPECTION.md). |
| `screen_normalize(path, out, from, to, fps, speed)` | Rebuild a sparse recording's frame timeline before trimming and changing speed. Creates a constant-rate MP4 for reliable later seeks; `out` can't take a draft's name (`-draft-N`). In a workspace thread, `out` must be in the thread (#472). See [Screen rendering](SCREEN_RENDER.md). |
| `screen_render(path, out, camera, overlays, easing, look, duration, fps)` | A source-pixel camera with anchored masks, blur, spotlights, click markers, boxes and output-pixel text, in the colours and font of `look` (#348). Uses the existing local motion renderer. In a workspace thread, `out` must be in the thread (#457). See [Screen rendering](SCREEN_RENDER.md). |
| `audio_stats(path, from, to)` | What a file's sound measures, since the agent can't listen: see [Measuring sound](#measuring-sound). |
| `scenes(path, from, to, threshold)` | The shot changes in a video, from ffmpeg's `scdet` over frames shrunk to 180 lines: each one's `[mm:ss.cc]` time and how big a change it is (0 to 100), and cuts a minute and seconds a shot. `threshold` (0.5 to 100, default 10) is how big a change counts; below about 0.3 ordinary motion counts too (215 "cuts" in 20 s of moving test pattern at 0.1), so it's refused; 0.5 is the floor to leave headroom over that. At most 100 cuts are listed, the first ones, then the count left out and the `from` to call again with (#355). It finds changes of shot, such as a cut to b-roll, a new slide or another camera, not jump cuts within one shot: in the first minute of the v2 edit, the two cuts that changed the framing scored 5.9 and 7.5, and eight jump cuts scored under 1 or not at all, below ordinary movement. Decoded with the hardware where there's a decoder: a minute of 4K HEVC phone video took 21.6 s, against 165.6 s in software; a 4-minute 1080p60 screen recording took 29.5 s. A cut on the first frame looked at counts, since the scan starts a frame early; a file whose length ffprobe can't tell is scanned over the asked-for range, or to the end without a pace. |
| `frames(path, every, from, to)` | Stills from a video, one every `every` seconds (default 60), saved to a temp folder; returns their paths with `[mm:ss]` times, so a client that reads images can see slides and screen shares, or where the speaker is before framing a clip. `from` and `to` (seconds) take one stretch. An HDR source's stills are brought to SDR, as `render` shows it. Stills close together (5 s on 1080p, 1.25 s on 4K) come from one ffmpeg reading the stretch once (a minute of 1080p at `every: 1`: 21.0 s to 0.8 s); further apart, each still is read by seeking to it, so a long 4K phone video takes seconds, not minutes (#326). |
| `captions(path, clips, perCue, lit, upper, maxSeconds, pauseSeconds, model, language)` | Word-by-word captions for the video `render` will make from `clips`, as SRT timed to the finished video: up to `perCue` words a cue (default 3), in capitals if `upper`. With `lit` (default on) the word being said is lit: each word after a cue's first carries its start, as in WebVTT karaoke, `so <00:00:00,320>this <00:00:00,630>is`, and render lights each word from its time to the next's; a cue of one word is written `*like this*`. The page is written once, not again for every word, about half the text at three a cue (#354). A new cue starts at each clip, after a sentence, after a pause of `pauseSeconds` (0.05 to 5, default 0.5), or when its words span `maxSeconds` (0.3 to 10, default 1.2), and a cue stays up into a pause shorter than `pauseSeconds` (#350). Each clip is transcribed with two seconds either side, clips whose padded stretches overlap are transcribed together as one, and a word belongs to the clip its middle falls in. `model` and `language` work as in `transcribe`; detection listens to the opening clips, up to a minute of them, so a silent first clip doesn't stop it. |
| `captions(project)` | The same word-by-word SRT for an `edit` project's cut, timed to its finished video with speed, transitions and J and L cuts, from the word cache with the project's fixed words put in; `perCue`, `lit` and `upper` default to the project's captions; `maxSeconds` and `pauseSeconds` work as above. Pass it to `motion` as `captions` over the project's render. |
| `pauses(path, from, to, noise, shortest, minPause, margin)` | The pauses in a file's sound (ffmpeg's `silencedetect`, quieter than `noise` dB, default −35, for at least `shortest` s, default 0.25), a `start end length (s)` header with the total, one line each (at most 100, then the count left out and the `from` to call again with; the clips stop there too, #355), then `render`'s `clips` as JSON: what's between pauses of at least `minPause` s (default 0.4), `margin` s (default 0.15) kept into each, a stretch of 0.3 s or less joined to the next. |
| `measure(path)` | A finished video's picture size (WxH), length, integrated loudness and true peak; its cuts come from `scenes`. |
| `edit(project, ops)` | Changes a project file, an edit kept between calls; see [Projects](#projects). Applies `ops` in order, all of them or none, saves the file, and returns an outline of the cut. Makes the file, and its folders, if they aren't there; with no ops it only reads it. In a workspace thread it takes only that thread's project files, so the project folder's own changes only when the user keeps a version (#400). There it also saves a source's path from the project file's folder (`../../footage/talk.mp4`) when the agent gave it whole, through the thread's folder, another thread's or the project's own, and mends any the file already names that way with a `relink`, fixed words' paths too, so a kept edit never names a thread's folder (#559, #608). |
| `render(project)` or `render(path, clips, …)` | Renders a project, or cuts `clips` out of one video and joins them, into one MP4 with ffmpeg; see [Render options](#render-options). Saves to `out`, or `<name>-render-N.mp4` beside the project (`<name>-short-N.mp4` beside the source), and never overwrites a file. It refuses an `out` named like a draft (`-draft-N`) unless `draft` is true, since the workspace deletes older drafts (#426). In a workspace thread it renders only that thread's project files, into the thread (#397). `edit` is held the same way, and `screen_render`, `motion`, `look`, `screen_normalize`, `screen_watch` and `screen_frames` write only in the thread (#457, #472); see [WORKSPACE.md](./WORKSPACE.md). An HDR source (HLG or PQ, which phones record by default) is brought to SDR BT.709 first, and a render with one in it is tagged BT.709; see [HDR sources](#hdr-sources). A call with a `progressToken` gets `notifications/progress` out of a total of 1 as ffmpeg encodes, from its `-progress` report against the cut's known length; encoding is the first 0.9, and joining, mixing and levelling the sound the rest (#567). A project's render gives its first 0.1 to hearing its captions' words not yet cached and drawing its overlay pages (one step a page), and a project's caption and text lines drawn for the first time take the 0.05 before its encoding (#622). |
| `motion(script, path, captions, size, duration, fps, out)` | Motion graphics written as code: an HTML page rendered in a pinned headless Chrome; see [Motion graphics](#motion-graphics). Saves to `out`, or `<name>-motion-N.mp4` beside the video or script, and never overwrites a file or takes a draft's name (`-draft-N`). In a workspace thread the page and the video stay in the thread (#457). |
| `look(file, page, path, duration, board, size, out)` | Shows a look made for one video before editing starts: builds the agent's look module, draws a storyboard of `board` (words from the video) in it, and saves the clip and a sheet of twelve stills beside the look. In a workspace thread the look, `page` and `out` stay in the thread (#457). See [Looks](#looks). |
| `music(script, duration, out, tempo, key, energy, seed)` | Background music written as code: a generator module played into Web Audio's `OfflineAudioContext` in the pinned headless Chrome, saved as a WAV at −14 LUFS for `render`'s `audio`; see [Music](#music). Never overwrites a file. |
| `guide(topic, section?)` | A playbook for one job, from [`plugin/`](../plugin/README.md): `brief` (start here when the user hasn't said what kind of video it is: it reads the transcript, decides the format and picks the playbook), `product-demo` (product demos and software walkthroughs, including silent recordings in any aspect ratio), `viral-short`, `long-form`, `look`, `hooks`, `retention-editing`, `captions`, `motion-graphics`, `music`, `color-grade` (measure, correct, match the shots, then a free LUT look), `style-match`, `talking-tutorial` (a long talking-head tutorial in an edited creator style: two framings, keywords, card scenes, a face circle over screens), `cocktail` (mixes every style playbook into one video: the best scene for each moment, one look, run as passes), `faceless-tutorial` (a tutorial or explainer in a dark neon style with 3D scenes: screens flying in as cards, neon lists, flying letters, duotone flashes), or `reviewer` (the checks a finished video has to pass). It starts with the folder holding the playbook's scripts, kit and templates. `section` returns only the part under the first heading containing it (case ignored), down to the next heading at that level; a section the playbook doesn't have lists its headings. |
| `status` | Whether mockingbird is ready: the transcription model in use (or, in `transcriptionModelError`, the file it looked for and what to run), the speech detection model, ffmpeg, whisper-server, the Chrome that `motion` renders HTML in (`chromeMissing` names Chrome or each font not downloaded), how many words the dictionary has, and `oldPlugin`: how to switch when Claude Code still has the mockingbird-studio plugin from before v0.4.2 (#256). `whisperServer` is true only when the one transcribe would run answers `--help` within 10 s; when one is there but won't start (a build for a newer glibc, no execute permission), `whisperServerError` says why. |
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
| `inserts` | `[{ path, from, to }]`: pictures or videos laid over the whole frame for a stretch of the finished video (b-roll) while the speech carries on. They sit under the captions and are scaled to fill. A video's own sound isn't used. |
| `audio` | `[{ path, at, volume, loop, duck }]`: sounds mixed under the speech from `at` seconds in. Music is `loop: true, duck: true` at about 0.15: it repeats to the end and drops while someone speaks (auto-editor's defaults: 85% down once the speech is above 4%, in 100 ms, back up in 500 ms). `volume` is relative to the speech brought to −14 LUFS first, so it means the same on a quiet recording as on a loud one. A sound effect is a path and an `at`. **`ducking`**, `{ threshold, ratio, attack, release }`, is how the `duck` sounds drop under the speech, as ffmpeg's `sidechaincompress` takes them (#345). `threshold` is the speech's level that starts it, 0.000976563 to 1 (default 0.04), `ratio` 1 to 20 (default 8), `attack` the milliseconds to go down (default 100) and `release` to come back (default 500). Any left out keep their default. When a sound ducks, the result says the values it used (`ducked under the speech at threshold 0.04, ratio 8, attack 100 ms, release 500 ms`). |

Every `from` and `to` is in seconds: of the source for `clips`, of the finished video for `texts`, `inserts` and `adjust`. A clip missing either says which, as `clips[1] has no \`from\``. With `project`, only `out`, `draft`, `soundOnly` and `captions` apply: the project holds the rest, so `render` refuses any other option given with it and names them (#360). `captions` given with a project is drawn in place of the captions its words would make; the workspace's frame of one moment uses it to show the whole caption line (#635). It's ignored with `soundOnly`, and a `captions` that isn't a string is refused.

The sound comes out at −14 LUFS (within about half a dB), the loudness Shorts, Reels, TikTok and YouTube play at, with peaks under −1.5 dBTP, so a quiet phone recording doesn't sound weak next to everything else in the feed. The sound is measured, measured again through the peak limiter, and the gain corrected once; a single pass of ffmpeg's `loudnorm` fell 1 to 2 dB short on quiet recordings with loud peaks (#127). The gain stops at +30 dB, so a recording quieter than −44 LUFS comes out under −14, and silence is left as it is. The result gives the loudness measured and reached (`sound -28.0 LUFS, brought to -14.0 LUFS`), and says `gain clamped at +30 dB` when the cap held it short (#359).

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
- **`transcription`**, `{ "model": "ggml-large-v3-turbo-q5_0.bin", "language": "de" }`, is the model and language the project's words are heard with, when not the user's settings. `silence` (−90 to −10 dB, default −35) is the level below which sound counts as a pause between words: the gaps that place word times and that `cut_words` lands in (#351). Lower it for a quiet room, raise it over steady background noise; `audio_stats` gives the noise floor. Words heard at a set level are cached apart from the default's. `transcribe` with the project and a `model`, `language` or `silence` sets it. With the language on `auto`, the language is detected from the first stretch heard (its start, middle and end), as `transcribe` does. **`words`**, `[{ "path", "at", "word" }]`, are words heard wrong and fixed by hand (#408): the word said `at` seconds into the source `path` (its start as heard) reads `word` in `transcribe`, `captions`, `render` and `cut_words`. `fix_word` sets them. A batch that changes `transcription` between two `cut_words` or `fix_word` ops is refused.
- **`level`** evens out loudness between sources (#265): `true` for −16
  LUFS, or `{ "target": -18 }`. `render` measures each source's sound once
  (ffmpeg's `ebur128`) and puts a `gain` on all its clips, up to 30 dB either
  way, so a quiet recording and a loud one meet in the middle. It keeps each
  speaker's own dynamics, and the finished video is still brought to −14 LUFS.
  The log says what it measured and the gain it set. A source quieter than
  −60 LUFS (silence, a card) is left alone; the result names it, and any source
  the 30 dB cap held short. D5's seven speakers' spread: 21.1 LU to 1.9 LU.
- **`captions`** makes word-by-word captions for the cut as it is when it's
  rendered, as the `captions` tool does: `perCue`, `lit`, `upper`, and `y`
  (where their middle sits). Leave it out, or `null`, for none.
- **`look`** is the video's look ([Looks](#looks)): `file` (the look module the agent wrote), `mood` (the vibe the user picked), and `approved`, true once the user has seen the board and said yes. `{ "skipped": true }` records that the user said to edit without one. `by` is who settled it, written by the engine (#321): an edit that newly approves or skips the look sends the client `elicitation/create` naming the project, the look file and the mood, with the look's file stem as `x-mockingbird-look` in both the schema and `_meta` (Codex keeps only `_meta`) so the workspace can show its board; in a workspace conversation it names only the mood and the video, no path (#405). The user's accept saves `by: "user"`; a decline, a cancel or an error fails the whole batch and leaves the file as it was. The same look already confirmed asks nothing; a changed file or mood asks again.
  With no way to ask (a client without the elicitation capability or older than MCP 2025-06-18, the CLI, or `MOCKINGBIRD_LOOK_CONFIRM=off`) the engine takes the agent's word and saves `by: "agent"`. A non-interactive run (`claude -p`, say) cancels every question at once, so every edit that settles the look fails there; such a run needs `MOCKINGBIRD_LOOK_CONFIRM=off` in the server's environment. A `by` the agent sends is overwritten. Anything but `by: "user"`, old projects included, reads "on the agent's word, not confirmed by the user" in the outline and in `render`'s result.
  This can't prove a person approved: a hand edit of the JSON, a client without elicitation, or a client hook that answers the question for the user all get past it. It puts the question in front of the person, not the model.
  `render` refuses a project with graphics (texts or HTML overlays) until its look is approved or skipped, and the refusal says what to ask the user (#264). A draft is held back too; a sound-only render and a cut with no graphics aren't. An approved look whose file is gone is refused as well.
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

In a project folder the workspace versions (#370), each `edit` that changes the project saves a version, titled with what changed in words, and `motion` does for a page in that folder. Only `.json`, `.html`, `.css` and `.js` files are versioned, never footage, assets or renders, and a folder nobody made a project is left alone. A page in such a folder may also read the project's `footage/` and `assets/`, which is where a thread's links lead.

### Speed, moves and transitions

A clip can also have:

- **`speed`**, 0.25 to 4: the picture and its sound faster or slower
  (`setpts`, and `atempo` for the sound, which keeps the pitch). The clip
  lasts its source stretch over its speed, and what's on it, the captions
  and the transcript are timed to that.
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

Transitions work with up to 100 clips for now; longer edits render in
batches, and a transition can't cross one yet.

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
([HTML pages](#html-pages)), without `path`: it gets `mockingbird.width`,
`height`, `fps`, `duration` and `frame`, and anything it doesn't paint
shows the video. Its `mockingbird.audio` joins the project's sound, timed
from the overlay's start. Each rendered overlay is kept in
`~/.mockingbird/cache/overlays/`, by the page's folder (each file's name,
size and time) and the size, rate and length, so a render after an edit
draws only the overlays that changed. On an M3, a 9 s project with a kit
title card and lower third rendered in 4.3 s, and again after a `split`
and a `remove` in 1.7 s.

### Music in a project

A project's sound can be generated instead of a file: `{op: "add", type:
"audio", generator: {generator: "/abs/lofi.js", tempo: 80, key: "A minor",
energy: [[0, 0.2], [30, 0.8]], seed: 1}, volume: 0.15, duck: true}`. The
generator is one of [`music`](#music)'s. `render` makes the bed as long as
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
  it's shown.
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
changed file or another model is heard again. Only the stretches a project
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
and fillers are better cut from `pauses.sh` in the **retention-editing**
playbook.

A project renders to the same video the same edit gives as `render`'s
parameters: on a 17.5 s vertical edit of three clips with a title and
ducked music, every frame matched and both came out at the same loudness.
A 15.5 s project joining a 1080p60 screen recording and a 4K HEVC portrait
phone video, with captions, rendered in 17.3 s on an M3, most of it hearing
the clips for the captions; the phone video is 5 GB.

## Making a short

The server also offers one prompt, `make_short`, which a client lists next to
its own commands (in Claude Code: `/mcp__mockingbird__make_short <path>`). It
tells the client's model how to use the tools together: read the transcript,
pick one to three moments of 15 to 60 seconds, get the word times around each,
cut on word boundaries, make word-by-word captions with `captions`, frame the
speaker with `frames`, and `render`.

For the editing itself (hooks, pacing, captions, b-roll, sound), call
`guide`. The server's instructions, sent when a client connects, tell its
model which topic fits which job. Claude Code can load the same playbooks as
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
skin-coloured pixels sit from the skin-tone line. Each number comes with
what a graded talking head usually shows, so the agent grades by measuring:
`scopes`, an effect, render, `scopes` again, then `frames` to look. The
`color-grade` playbook sets out the steps and ships five looks as `.cube`
files for `lut`, and the reviewer fails a render on colour.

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
are labelled BT.709 too, so the file is tagged whichever clip comes first.
An SDR-only render keeps its source's tags, untagged or not.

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
one stretch of it with `from` and `to`, it reports:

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
  average.
- **Sections**, where the level changes by 4 dB or more for at least 4
  seconds on both sides: music dropping out, a chorus starting. In a file
  that's mostly speech the level follows the speaker, so they're left out
  there; measure the music file.

On a 13.5 s file of speech with a 96 BPM kick mixed 20 dB under it, it
reported 19.1 dB under the voice; on the kick alone, 96.0 BPM and clipping.

## Motion graphics

`motion` renders motion graphics the client writes as code, frame by frame,
and ffmpeg encodes the frames. It's mockingbird's answer to Remotion and
HyperFrames. `script` is an HTML page, rendered in a pinned headless Chrome.
(Until #169, `motion` also drew `.ts`/`.js` canvas scripts with Core
Graphics; a canvas script becomes a page with a `<canvas>`, and the
motion-graphics kit's `page()` does that wrapping.)

A page that imports `from "KIT"`, as the kit's templates do, gets the kit:
`motion` loads a copy beside the page with `"KIT"` swapped for the kit's
file URL, and deletes the copy after (#213). Leave `"KIT"` as it is. A page
that imports `from "STYLES"` gets the explainer styles (`styles.js`, built
from the motion-graphics skill's `styles/` folder) the same way.

### HTML pages

A page can import the kit `from "KIT"`, the explainer styles `from "STYLES"`
and three.js `from "THREE"` (0.187.0, shipped in the plugin, #270) with its
light and post-processing add-ons `from "THREE_ADDONS"` (#275); `motion`
fills each one in with its file. A page that imports three.js is drawn on the
GPU (ANGLE on Metal on macOS, falling back to Chrome's software renderer when
the GPU can't start; elsewhere, software), and 2D pages keep software
rendering so their pixels don't change. On an M3, 10 s of a
lit, shadowed 1920x1080 scene with footage as a texture drew in 33.4 s,
against 199 s in software. A page (`motion`, `look`, an overlay) or a `music` generator reads files only in its own folder and below, the fonts' folders and the plugin's, plus the look's folder for a look board; anything else fails with an error naming the file and those folders (#312).

```html
<!-- title.html -->
<style>
  body { margin: 0; font-family: system-ui; }
  .title {
    position: absolute; left: 140px; top: 235px; width: 800px; height: 190px;
    display: grid; place-items: center; border-radius: 36px;
    background: #FFD500; color: #111; font-weight: 900; font-size: 92px;
    animation: pop 0.9s 0.1s cubic-bezier(0.34, 1.56, 0.64, 1) both;
  }
  @keyframes pop { from { transform: scale(0.6); opacity: 0; } }
</style>
<div class="title">3 MISTAKES</div>
<script>mockingbird.audio = [{ path: "whoosh.wav", at: 0.1 }];</script>
```

- **Chrome** is chrome-headless-shell, one pinned version, so a page renders
  the same on every Mac. `mockingbird models pull chrome` downloads it
  (about 100 MB) into `~/.mockingbird/bin/` and checks its sha256;
  `MOCKINGBIRD_CHROME=/path` uses another build instead. Without either,
  `motion` says so and does nothing.
- **Fonts** come with Chrome (about 52 MB, [NOTICE.md](../NOTICE.md)), so
  text looks the same on every machine: a page can name `Inter`,
  `Charis SIL`, `JetBrains Mono`, `Noto Sans Bengali`, `Noto Sans
  Devanagari`, `Noto Sans Arabic`, `Noto Sans Hebrew`, `Noto Sans Thai`,
  `Noto Sans Tamil`, `Noto Sans SC`, `Noto Sans JP` and `Noto Sans KR`, and
  the display, hand and typewriter faces the styles use (`Anton`,
  `Bebas Neue`, `Oswald`, `Archivo Black`, `Playfair Display`,
  `Space Grotesk`, `Montserrat`, `Bangers`, `Nunito`, `Cormorant Garamond`,
  `Fraunces`, `Caveat`, `Kalam`, `VT323`, `Space Mono`, `Silkscreen`,
  `Courier Prime`, `Comic Neue`, `Arvo`), in CSS or a canvas's `font` (the
  full names), and each loads the first time text needs it. `Noto Color
  Emoji` (the COLRv1 build, 5 MB) is last in every stack, so an emoji draws
  the same everywhere. Captions use their style's font, then the Noto family
  for the script, then the emoji. Han characters are drawn in Japanese,
  Chinese or Korean shapes by the captions first: any kana makes them
  Japanese, any Hangul Korean. Han alone goes by `MOCKINGBIRD_LANGUAGE` when
  it's `ja`, `zh` or `ko`, and Chinese otherwise.
  Each family's licence file lands in `~/.mockingbird/fonts/licences/`.
- **Your own fonts**: put any `.ttf`, `.otf`, `.woff` or `.woff2` in
  `~/.mockingbird/fonts/user/` and name it after its family: `Brand
  Sans.ttf` is `"Brand Sans"`, `Brand Sans Italic.otf` its italic. As many
  as you like. `motion`'s result lists the fonts each render's text was
  drawn in, so a substitution can't hide. A project has fonts of its own too (#396): any font file in its `assets/fonts` can be a text's `font` or the captions' style's, by its file's name with or without the extension (`Brand Sans.ttf` is `Brand Sans`). A pinned family of the same name wins. `render` loads only the files that text is set in.
- **A font the page doesn't have is a warning** (#276): the first family of
  every canvas `font` and of every element with text that's drawn should be
  one of those, or one the page loads with `@font-face`. A generic family
  (`sans-serif`, `system-ui`) or a system font (`Futura`, `Helvetica Neue`)
  first draws something different on every machine, so the render finishes
  in Chrome's fallback and `motion`'s result ends with a warning naming the
  font. If a pinned font isn't downloaded, the warning says to run
  `mockingbird models pull chrome`. Captions whose style's font isn't
  downloaded are drawn in a fallback the same way, and `render`'s result
  says so, as it does for a project's font whose file has been removed since or that Chrome can't read: what was set in it is drawn in the captions' font, or the style's own. `doctor` names the missing fonts. (#276 asked for a failure; the
  user chose a warning, so a missing font degrades a render rather than
  breaking it.)
- **The page** is the size of the video, with a transparent background.
  Anything Chrome draws works: CSS, SVG, gradients, blend modes, filters,
  the fonts above or ones loaded with `@font-face`, images by relative
  path. Without `path`, a transparent page comes out over black; with
  `path`, it's laid over each frame of that video, whose sound is kept.
- **Time.** For the frame at `t` seconds, mockingbird sets every CSS
  animation, transition and Web Animation to `t`, runs the
  `requestAnimationFrame` callbacks with `performance.now()` and
  `Date.now()` frozen at `t`, and calls `mockingbird.draw(t, m)` if the page
  set one, waiting for it if it returns a promise. Animations in the
  stylesheet start at 0, so `animation-delay` times them; one that starts
  later, say when `draw` adds a class, runs from the frame it started on.
  `setTimeout` runs in real time, so nothing should be timed with it.
  `Math.random` is seeded, so a page renders the same every time.
- **Drawing the video.** With `path`, a page that sets
  `mockingbird.drawVideo = true` as it loads isn't laid over the video:
  it gets each of the video's frames as `m.video`, an `ImageBitmap`, before
  `draw` runs, and draws the whole picture itself. Several tabs draw at
  once, and each also steps through the frames other tabs capture, so its
  page sees every time; on those steps `m.video` is a blank picture, so no draw sees a
  frame ahead of its own. That's how a page zooms,
  shakes or cuts between framings of the video, puts it in a
  picture-in-picture, or blurs it behind a glass card:
  `ctx.drawImage(m.video, …)` on a `<canvas>`. ffmpeg decodes the frames
  and hands them over as JPEGs (quality 2). On an M3, 150 frames at
  1080x1920 took 2.8 to 2.9 s this way against 2.0 s laid over the video.
  A `<video>` element seeking frame by frame took about 290 ms a frame, so
  the engine doesn't use one.
- **`mockingbird`** is a global set before the page's own scripts run, and
  `draw`'s `m`: `width`, `height`, `fps`, `duration`, `frame`, `video` (with
  `drawVideo`) and `cues` (from
  `captions`, as `{ start, end, text }`). A page can build its captions from
  `cues` as it loads.
- **Sound:** `mockingbird.audio = [{ path, at, volume, loop, duck }]`, paths
  from the page's folder, mixed in as `render`'s `audio` is: from `at`
  seconds, at `volume`, repeated with `loop`, dropped while the video's
  speech plays with `duck`, and the whole sound brought to −14 LUFS.
- **Errors** say when they happened (`the page failed by 2.40 s (frame 72): …`,
  or while loading), end with the last 20 lines of the page's console, and save
  nothing. An uncaught error or rejected promise fails the render, as does a
  script, image or stylesheet that doesn't load (`couldn't load
  file:///…/logo.png`). Pages share code with `<script type="module">` imports.
- **Speed.** Several tabs capture frames at once, one per core up to 8. On
  an 8-core M3, 5 seconds of a title over a 1080x1920 video at 30 fps took
  2.2 to 2.6 seconds, with the sound mixed and levelled. The whole motion
  pass of a 6:28 1080p30 long-form edit took 542 s, against 777.5 s on the
  Canvas engine this replaced. The first render after a pull is slower
  (5.7 s) while macOS checks the new Chrome.
- **No network.** Chrome runs in a process under macOS's sandbox with the
  network denied, so a page can't fetch anything from the internet. Chrome's own
  sandbox can't run inside that one, so it's off.

## Looks

A look is a style written for one video (#262), so graphics aren't the same
from one video to the next. The agent reads the transcript, settles a mood
with the user and writes a module like the ones in
`plugin/skills/motion-graphics/styles/`: a default export
`{ id, name, category, make(ctx, t, m) }` whose `make` returns the ten
pieces every style draws (surface, title, label, node, box, link, store,
stat, mark, finish) and anything else the look adds. The module can
import from `"STYLES"` (every style and the helpers in `styles/look.ts`) and
from `"KIT"`. The steps are in `guide("look")`: the agent makes three deliberately different looks for each video (safe, bold, strange), each following two constraint cards drawn from the transcript and avoiding a list of default clichés, and the user picks one to refine (#268).

`look(file, page, path, duration, board, size, out)` builds the module with Bun into
`<name>.look.js` beside it, with what it imports bundled in. A mistake comes back as
`file:line:column` with the line. It then draws the board in Chrome the way `motion` does. The board is the
agent's own `page`, which imports the look `from "LOOK"` and shows the
video's real content, drawn over `path` if one is given. Without a `page`, it's
`plugin/skills/motion-graphics/templates/look-board.html`: an 8.5 s storyboard of `board`, which is
`{ title, points: [up to three labels], stat: { value, unit, label } }`, with the limits in its schema (60, 24, 4 and 24 characters), and a look missing one of the ten pieces is told which,
default `size` 1920x1080. It saves `<name>-board-N.mp4` (or `out`) and
`…-sheet.jpg`, a 4x3 contact sheet. Pages for the edit import the
built module by the file URL in the reply. On an M-series Mac, a test
look's board drew in 3.6 s at 1280x720.

## Music

`music` makes background music from code, so there are no samples to
license. `script` is a generator, a JavaScript module:

```js
// drone.js
export default function (ctx, { duration, tempo = 80, key, energy, seed }) {
  const o = ctx.createOscillator();
  o.frequency.value = 110;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, 0);
  g.gain.linearRampToValueAtTime(0.3, 2);
  o.connect(g).connect(ctx.destination);
  o.start(0);
}
```

- **`ctx`** is an `OfflineAudioContext`, stereo at 48 kHz, as long as
  `duration`. The generator schedules its sound on it (oscillators, filters,
  gains, buffers it fills, convolvers, compressors) and returns, or resolves
  once it has; Chrome then renders the whole track at once. 60 s of the
  plugin's lo-fi generator takes about 6 s, most of it starting Chrome and
  levelling.
- **Make each bar when it's about to play.** A note made up front sits in
  the graph from the start, and Chrome works through every one for every
  block of sound, so a track scheduled all at once takes time that grows
  with the square of its length: 300 s of `corporate.js` took over 6
  minutes that way, 18 s bar by bar (#272). The plugin's `lib.js` has
  `soon(ctx, t, make, lead = 1)`, which runs `make` when the track is `lead`
  seconds short of `t` (with `OfflineAudioContext.suspend`); wrap each bar's
  notes in it. While Chrome renders, the page collects its garbage every
  second, so finished notes leave the graph.
- **The second argument** has `duration`, `sampleRate`, `seed`, and the
  `tempo`, `key` and `energy` the call gave, for the generator to read.
  `energy` is 0 to 1, or a curve of `[seconds, level]` points, so the music
  can build and drop with the edit's sections.
- **The same arguments make the same track.** `Math.random` is seeded from
  `seed` (default 1), so a generator can use it freely, and another seed
  makes a variation. Not the same bytes, though: Chrome adds up a node's
  inputs in an order that changes between runs, so the float rounding
  differs in the last bits (at most about 6e-8 before levelling, a few steps
  of 32768 in the WAV), never audibly.
- **The WAV** is 16-bit stereo at 48 kHz, brought to −14 LUFS with its peaks
  held under −1.5 dBTP, like everything mockingbird makes. Under speech,
  give it to `render` as `{ path, volume: 0.15, loop: true, duck: true }`.
- It runs like a `motion` page: in Chrome, which can't reach the network,
  started under the OS sandbox where there is one.

The plugin's generators are in `plugin/skills/music/generators/`, with the
instruments they share in `lib.js`: `lofi.js`, `ambient.js`,
`corporate.js`, `cinematic.js` and `electronic.js`. Each reads `tempo`,
`key` and `energy`, and energy brings its layers in as it rises. Which one
suits which video, and how to draw the curve, is in `guide("music")`.

## Without MCP

An agent with a shell can run `mockingbird transcribe <file>` (with
`--words`, `--from` and `--to`, the same as the tool) and `mockingbird
dictionary`. The rest of the tools are MCP only for now.
