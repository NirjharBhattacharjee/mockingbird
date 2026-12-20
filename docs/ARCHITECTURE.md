# mockingbird — architecture

> **Status:** pivot step 1 done (#135): dictation is gone, and mockingbird is a
> video editing engine for AI agents, served over MCP, on macOS, Linux and
> Windows. The plan for the rest is [#134](https://github.com/NirjharBhattacharjee/mockingbird/issues/134).
> **Owner:** bhattacharjeenirjhar26@gmail.com
> **Last updated:** 2026-12-08

This document is the single source of truth for what mockingbird is, what it's
built from, and why. When architecture changes, this file changes in the same
PR.

The dictation-era version of this document (the Fn hotkey state machine, text
injection, the cleanup model, the launchd agent) is in git:
`git show v0.3.2:docs/ARCHITECTURE.md`.

## Changelog

| Date | Change |
|---|---|
| 2026-12-13 | The grade (#538): a clip's colour is one `grade` effect, baked by `packages/grade` into one `.cube` from the camera's published log formula, used by `render`, `scopes` and the workspace's still alike; see [COLOUR.md](./COLOUR.md). |
| 2026-12-08 | The workspace is allowed (#368): one UI served by the engine, a desktop shell on Electron that holds no editing logic, a server on this computer, and remote access the user turns on. Its design and rules are in [WORKSPACE.md](./WORKSPACE.md); its server, page and desktop window are built (#376 to #378). |
| 2026-11-19 | Subject masks (#260): a mask's `shape: "subject"` is MODNet's matte of each frame, run on onnxruntime in a new `packages/matte` and fetched only by `models pull modnet` (26 MB, Apache-2.0). render makes it before the graph, caches it, and reads it back with `movie=` through the clip's own framing. |
| 2026-11-18 | Camera and light for motion pages (#274, #275): the kit's `view()` is a 2.5D camera with depth, named presets on the spring and seeded-noise shakes; `page(draw, { blur: true })` averages four sub-frame draws for motion blur. A theme names one `light` that sets shadows, rims and sweeps. Six three.js add-ons (RoomEnvironment, EffectComposer, RenderPass, UnrealBloomPass, BokehPass, OutputPass) ship in `vendor/three-addons.min.js` for `from "THREE_ADDONS"`, bundled from the same npm 0.187.0, nothing fetched at render time. |
| 2026-11-19 | The rest of #276: each family's licence downloaded beside the fonts; user fonts from `~/.mockingbird/fonts/user/`, named by file; `motion`'s result lists the fonts drawn; each style's typography roles in `styles/roles.json` (read from what it draws) and `captionStyle.look` to take them; caption `pop` and `**keywords**`; Chinese and Japanese captions chunked by characters and joined without spaces; 20 characters a second at most per cue; captions follow each paragraph's direction (`unicode-bidi: plaintext`); `fit()` in the kit. |
| 2026-11-19 | Colour emoji (#276): Noto Color Emoji (the COLRv1 build, 5 MB, OFL, from googlefonts/noto-emoji) is pinned and last in every font stack: the 86 styles, the kit's themes and the captions, so an emoji draws the same on every machine. |
| 2026-11-18 | A missing font warns, and caption styles (#276): a page's text whose first family isn't in `document.fonts` (a generic, a system font, or a pinned one not pulled) is drawn in Chrome's fallback, and `motion`'s result warns with the family's name instead of saying nothing; captions in a font that isn't downloaded do the same in `render`'s result. #276 asked for a failure; the user chose a warning (degrade, don't break). Captions take a `captionStyle`: presets (`classic`, `subtitle`, `creator`, `pill`) or fields over one. |
| 2026-11-18 | Pinned fonts for the styles (#276): `models pull chrome` also downloads the 19 OFL families the 86 motion styles use (about 7 MB), and every style and the kit's themes name one of them instead of a Mac system font. `status` reports Chrome as missing until every pinned font is there, `doctor` names the missing ones, and `setup` offers the download. |
| 2026-11-16 | 3D motion pages (#270): three.js 0.187.0 (MIT) ships in the plugin's `vendor/`, and `motion` fills in `from "THREE"` the way it does `"KIT"`. A page that imports it is drawn on the Mac's GPU (ANGLE on Metal); 2D pages keep software rendering, so their pixels don't change. 10 s of a lit, shadowed 1080p scene with footage as a texture took 33.4 s on an M3, against 199 s in software. |
| 2026-11-15 | Effects catalog, phase 3, part 2 (#200): `track` follows a box by zero-mean normalised cross-correlation on grey frames 320 wide, coarse then to the pixel, the template drifting toward each match; a mask's `path` takes its points, drawn as one shape moved by `overlay`, and so does an insert's box, for a title that follows a subject. |
| 2026-11-15 | Effects catalog, phase 3, part 1 (#200): `sync` lines up cameras by their sound (log-energy envelopes cross-correlated at 10 ms, then the samples at 8 kHz); `interpolate` makes slow motion from `minterpolate`'s motion-compensated frames, after the framing and before `fps`. |
| 2026-11-15 | Effects catalog, phase 2 (#198): chromakey, stabilize (ffmpeg's `deshake`: Homebrew's ffmpeg 9 has no vidstab), crop, freeze, reverse; a `mask` on any picture effect (rect, ellipse or polygon, feathered, moving), drawn per frame by `geq` and merged as alpha; inserts with a box, a blend mode, effects and moves; adjustment layers between the inserts and the text; `export` to FCPXML 1.10 and OpenTimelineIO (`packages/timeline/src/export.ts`). |
| 2026-11-14 | The speech is raised to −14 LUFS before music and effects are mixed under it (#212). On a −31 LUFS recording with a bed at volume 0.15, the music sat 2.2 dB under the speech and ducked 0.6 dB; now 16.6 dB under, ducking 12.9 dB. |
| 2026-11-14 | Chrome for every user (#250): `install.sh` and `install.ps1` download the pinned Chrome and its fonts after the models, warning instead of failing when they can't; `setup` offers it when it's missing; `doctor` checks it instead of the Core Text and Core Graphics lines left from before #155 and #169. |
| 2026-11-12 | Screen inspection shares source metadata, exact frame timing and decoding through `packages/video`. It rejects incompatible or unknown pixel geometry and reports the input coordinate space. |
| 2026-11-06 | `motion` swaps a page's `from "KIT"` for the kit's file URL in a copy beside the page (#213), so agents leave the templates' import alone: replacing it by hand hit a comment first, and a Windows path isn't a URL. |
| 2026-11-06 | Windows (#202): the plugin starts there (`launch.cmd`, `launch.ps1`); filter graphs go to ffmpeg in a file, since one for 100 clips is longer than a Windows command line; off Apple Silicon the default Whisper model is `small` Q5_1, as `large-v3` took 2.6x real time on a 2-core CPU (MODELS.md §6). |
| 2026-11-06 | Segment cache (#165): a project renders from segments of about 10 s kept in `~/.mockingbird/cache/segments/`, each keyed by its clips, what's drawn over it, the look and the engine, so an edit renders again only the segments it touches. On the v2 edit with four texts, changing one text took 16.4 s instead of 72.8 to 78.2 s. |
| 2026-11-06 | Effects catalog, phase 1 (#197): one `effects` catalog (`apps/daemon/src/effects.ts`) instead of a tool per effect, put on a clip's picture or sound after its framing; color, LUT, vignette, sharpen, blur, denoise, high-pass, compressor, de-esser; `scopes` measures a picture for grading. |
| 2026-11-06 | A project's overlays (#163): an HTML page on a clip, rendered alone with its transparency (ProRes 4444) and laid over the cut, cached in `~/.mockingbird/cache/overlays/`. A project sound can be a music generator (#170), its bed made at render time and cached in `~/.mockingbird/cache/music/`; `render(project, sound: true)` saves the mix alone as an .m4a. |
| 2026-11-06 | `render` copies the groups of pictures that need no change and encodes only the clip edges and reframed clips: 4.6x faster on a talk cut into 35 s clips, about 1.6x on the 96-clip v2 edit, with copied frames bit-identical to the source (#166). |
| 2026-11-05 | Fonts ship with Chrome (#156): `models pull chrome` also downloads Inter, Charis SIL, JetBrains Mono and Noto for Bengali, Devanagari, Arabic, Hebrew, Thai, Tamil and CJK (OFL, pinned, [NOTICE.md](../NOTICE.md)); captions and pages use them by name, so a Bengali caption or a CJK title is drawn the same with or without the system's fonts. |
| 2026-11-05 | A motion page can't reach the network on Linux or Windows either (#157): Chrome resolves no host name and sends the rest to a dead proxy, every request any tab makes is failed at the browser unless it's a file on this computer, and on Linux the runner starts in a network namespace where one can be made. Chrome is pinned for Linux x64 and Windows x64. |
| 2026-11-05 | Which ffmpeg (#154): the system one, not a pinned LGPL build; VideoToolbox measured slower, bigger and worse than x264 on the v2 edit ([§7](#7-rendering)). |
| 2026-11-05 | Linux and Windows, first part (pivot step 4): CI runs the checks on all three (#151); `models pull` downloads a pinned whisper-server on Linux and Windows (#153); releases build the command for five targets, `install.sh` runs on Linux, and `install.ps1` installs on Windows (#152). ffmpeg stays the system's, and `status` names any encoder or filter the engine needs that it was built without (#154). |
| 2026-11-04 | `transcribe` and `captions` take `model` and `language` per call; with the language on `auto` and a per-language map, the language is detected from the first speech and its model used (`enginesFor` in `runtime.ts`, #143). |
| 2026-11-04 | `models pull <name or URL>` downloads any Whisper model against the sha256 Hugging Face gives (or `--sha256`), pinned to its commit; `models use <file> --language <code>` saves a model per language (#143). |
| 2026-11-04 | One framing path: `render`'s parameters frame clips the way a project does, so the separate `vertical` graph is gone (same frames, measured); `captions` takes a project (#162). |
| 2026-11-04 | Every clip input and still is decoded with the hardware where it can be (`-hwaccel auto`: 4K HEVC rendered in 34.0 s against 91.1 s); `render(draft: true)` makes a half-size preview, reading 4K from proxies of just the stretches used (#167). |
| 2026-11-04 | J and L cuts: a project clip's `lead` moves its sound's cut off its picture's; each clip's input opens both stretches, and picture and sound are joined apart (#161). |
| 2026-11-04 | A project's clips can have a `speed`, `moves` (focus and zoom over time, drawn with `perspective` to a fraction of a pixel) and a `transition` in (`xfade` and `acrossfade`) (#161). |
| 2026-11-04 | Text-based editing (#160): a project's sources are heard once into a word cache (`~/.mockingbird/cache/words/`), with words placed by Whisper's DTW points and measured pauses; `transcribe(project)` gives the cut as text and `cut_words` cuts by quoting it; a project's captions come from the cache. |
| 2026-11-04 | The playbooks' shell scripts became engine tools, so they run on every OS: `pauses` (silencedetect, and the clips between pauses) and `measure` (size, length, loudness), with cuts from `scenes` (#158). |
| 2026-11-04 | Timeline, first part (#148): `packages/timeline` keeps an edit in a project file; the `edit` tool changes it with ops; `render` renders one, with clips from several sources framed to one size and rate, and captions made for the cut. |
| 2026-11-04 | The Canvas motion engine is gone (#169): `packages/motion`'s Canvas 2D over Core Graphics, Core Text and vImage, and `motion`'s `.ts`/`.js` scripts. `motion` renders HTML pages only, and the kit runs in them (#168). |
| 2026-11-04 | Captions and `render`'s texts are drawn as HTML in the pinned Chrome instead of with Core Text (#155), started under the no-network sandbox where there is one; the Core Text code is gone. Without Chrome, `render` falls back to libass or an `.srt`. |
| 2026-11-04 | `music` makes background music from a generator module played into `OfflineAudioContext` in the pinned Chrome, under the motion sandbox, saved as a WAV at −14 LUFS (#170). The plugin's first generator is lo-fi. |
| 2026-11-04 | `motion` renders an HTML page in a pinned headless Chrome (#145): `mockingbird models pull chrome`, a frame clock injected into the page, several tabs capturing at once, Chrome inside the motion sandbox. The Canvas engine stays until the kit is ported. |
| 2026-11-04 | `mockingbird setup` and `doctor`, and the plugin's `launch.sh`, which answers MCP with an install tool when mockingbird isn't installed (#141). |
| 2026-11-04 | `mockingbird record`: the microphone through ffmpeg (`avfoundation`, the input System Settings picked) into a file, for a voiceover (#142). |
| 2026-11-04 | `audio_stats` (#171): loudness, peaks, noise floor, voice against what's between phrases, the 1 to 4 kHz share, tempo and beats, sections. The reviewer playbook checks sound with it. |
| 2026-11-04 | `scenes`: shot changes from ffmpeg's `scdet`, decoded with the hardware where it can be (#164). |
| 2026-11-04 | mockingbird-studio moved into `plugin/` and is now the `mockingbird` plugin; a `guide` tool and server instructions give every MCP client its playbooks (#140). |
| 2026-11-04 | Long-form fixes (#127): `render` and `motion` reach −14 LUFS with a measured gain and a limiter instead of one pass of `loudnorm` (−15.9 → −14.3 LUFS on the v2 edit); `captions` hears overlapping padded clips as one stretch (171 s → 62 s for 96 clips); captions in a wide video are subtitle-sized. |
| 2026-11-03 | `render` opens the source once per clip with a seek instead of trimming one input: 2.4x faster on a 96-clip edit, and frame-accurate. Over 100 clips it renders in batches and joins them, to bound memory (#137). |
| 2026-11-03 | Pivot step 1 (#135). Deleted dictation and the meeting recorder: `packages/{hotkey,inject,context,llm,cue}`, mic capture and the system audio tap in `packages/audio`, the launchd agent, the pipeline and its FSM, learning, calibration, Ollama, the Bubble Tea screens and TUI.md. The dictionary's parsing and name matching moved to `packages/store`. With no daemon, every process opens `data.db` read-write. `apps/daemon/src/agent.ts` is now a stub that removes an upgraded Mac's leftover agent. |
| 2026-11-02 | `motion` draws gradient-outlined text, and refuses a font that isn't installed instead of falling back to Helvetica (#133). |
| 2026-11-01 | `motion`: Path2D, `ctx.filter`, and sound from the script (#131). Motion graphics written as code, drawn with Core Graphics through `bun:ffi` (`packages/motion`, #129). |
| 2026-10-31 | `render` gains framing, word captions, text, b-roll and sound for shorts (#126). |
| 2026-10-24 | `mockingbird mcp`: the engine's tools over the Model Context Protocol (#88). |

## Table of contents

1. [What this is](#1-what-this-is)
2. [Core principles](#2-core-principles)
3. [Technology stack](#3-technology-stack)
4. [How an edit flows](#4-how-an-edit-flows)
5. [The tools](#5-the-tools)
6. [Transcription](#6-transcription)
7. [Rendering](#7-rendering)
8. [State](#8-state)
9. [Everything is local](#9-everything-is-local)
10. [Repository layout](#10-repository-layout)
11. [Packaging](#11-packaging)
12. [Distribution](#12-distribution)
13. [Upgrading from dictation](#13-upgrading-from-dictation)
14. [CI/CD pipeline](#14-cicd-pipeline)
15. [Roadmap](#15-roadmap)
16. [Known gaps](#16-known-gaps)
17. [Versioning & how this doc evolves](#17-versioning--how-this-doc-evolves)

---

## 1. What this is

mockingbird is the engine an AI agent edits video with. The user brings the
agent (Claude Code, Codex, Cursor, Gemini CLI, any MCP client) and its
subscription; mockingbird gives it tools to read footage (transcripts with
word times, stills), and to cut, frame, caption, animate and render it. The
agent decides the edit. mockingbird runs ffmpeg, Whisper and its own
renderers on the user's computer, and never calls a model or a server.

The editing know-how (hooks, pacing, caption style, motion design) lives in
[`plugin/`](../plugin/README.md) as skills, a reviewer agent and a motion
design kit. Claude Code installs it as a plugin; every other agent gets the
same playbooks from the `guide` tool, which reads each skill's `SKILL.md`
(`apps/daemon/src/guide.ts`). The server's instructions, sent on connect,
point the client's model at it.

## 2. Core principles

Constraints, not preferences. Check any proposed change against them.

1. **Two languages, each with one job.** The engine (`apps/daemon` and every
   `packages/*`) is TypeScript on Bun, and so is the workspace's UI (`apps/web`);
   its desktop shell (`apps/desktop`) is TypeScript on Electron. The `mockingbird`
   command users type is Go, in `apps/cli` only; it finds the engine and hands it
   every command. Third-party programs (ffmpeg, whisper-server) run as subprocesses.
   We never write a `.swift`, `.mm` or `.rs` file; native macOS APIs are reached through `bun:ffi`.
2. **One UI, served by the engine.** The workspace is a web app. Its desktop shell (Electron) opens it
   and starts the engine, and holds no editing logic ([WORKSPACE.md](./WORKSPACE.md)). No native GUI toolkit.
3. **Local-first, no exceptions.** mockingbird makes no network call in normal
   operation. The only network activity is a download the user asks for:
   `mockingbird models pull` (and `models pull chrome`, and `models pull modnet`, which only a subject mask needs), the installer, which
   runs the first two, or `mockingbird setup`, which runs the same downloads and
   `brew install` after asking. The workspace's server listens on this computer. See [§9](#9-everything-is-local).
4. **Headless-testable.** Every tool runs and is tested with no GUI, no mic
   and no permission prompt: feed it a file, assert on the output. The one question the engine asks, the user's confirmation of a look (MCP elicitation, #321), is drawn by the client, and without it the tool still runs.
5. **Degrade, don't break.** A missing piece narrows what works instead of
   stopping everything: no dictionary means names come out as heard, no
   Chrome means captions through ffmpeg's `subtitles` filter or a sidecar
   `.srt`.

## 3. Technology stack

| Concern | Technology | Runs as |
|---|---|---|
| Engine | TypeScript on **Bun** ≥ 1.2, Bun workspaces | our process |
| Command | **Go** ≥ 1.26, `apps/cli` | one compiled binary |
| Decoding, cutting, mixing, encoding | the system's `ffmpeg` (Homebrew, apt, winget), never a copy we ship: a build with x264 is GPL ([#154](https://github.com/NirjharBhattacharjee/mockingbird/issues/154)) | subprocess |
| Speech detection | Silero VAD via `onnxruntime-node` | native module in-process |
| Speech-to-text | `whisper.cpp`'s `whisper-server` (Homebrew's on macOS, a pinned CPU build from `models pull` on Linux and Windows), default model `large-v3` Q5_0 | subprocess, HTTP on a free `127.0.0.1` port per call |
| Captions | HTML in the pinned chrome-headless-shell, screenshotted to PNGs that ffmpeg overlays | subprocess, under the no-network sandbox |
| Motion graphics | HTML pages in a pinned chrome-headless-shell, driven over the DevTools protocol | subprocess, under the no-network sandbox |
| Storage | `bun:sqlite` (`data.db`: the dictionary and settings) | in-process |
| Agent protocol | MCP, JSON-RPC over stdin/stdout | `mockingbird mcp` |
| Tests | `bun test`, `go test` | — |

**Is X allowed?** If we call it with `fetch()`, `Bun.spawn()`, or load it as
a prebuilt N-API module, yes, whatever it's written in. If it needs a
`.swift`, `.mm` or `.rs` file we write ourselves, no.

## 4. How an edit flows

```mermaid
sequenceDiagram
    participant U as User
    participant A as Agent (Claude Code, Codex, …)
    participant M as mockingbird mcp
    participant F as ffmpeg / whisper-server
    U->>A: "cut a short from talk.mp4"
    A->>M: transcribe(talk.mp4)
    M->>F: decode, VAD, Whisper
    M-->>A: [mm:ss] lines
    A->>M: transcribe(from, to, words: true) · frames(from, to)
    M-->>A: word times · stills
    A->>M: captions(clips) → render(clips, vertical, captions, …)
    M->>F: one ffmpeg filter graph
    M-->>A: talk-short-1.mp4
    A-->>U: the file, and what it covers
```

`render` can take the whole edit in its parameters, as above, or render a
project file the agent builds up with `edit` (pivot step 5, #148): clips
from any number of sources, with texts, b-roll and sounds attached to the
clips they belong to, so changing the cut doesn't break their timing.

## 5. The tools

The MCP server (`apps/daemon/src/mcp/`) serves the product's surface: tools still in `mcp.ts`, and each moved domain's `tools.ts`
([STRUCTURE.md](./STRUCTURE.md)). Each tool, with its options, is documented in [MCP.md](./MCP.md):

| Tool | Does |
|---|---|
| `transcribe` | timestamped lines, or word times, for a file or a stretch of it |
| `frames` | stills at an interval, for the agent to look at |
| `pauses` | the pauses in a file's sound, and render's clips between them |
| `measure` | a video's picture size, length, loudness and true peak |
| `audio_stats` | loudness, peaks, noise floor, voice against the rest, tempo and beats, sections |
| `scenes` | shot changes, with how big each is, and the pace (cuts a minute, seconds a shot) |
| `captions` | word-by-word SRT timed to the video `render` will make |
| `edit` | changes a project file with ops (add, remove, split, trim, move, set) and returns an outline |
| `render` | a project, or cuts from one video: framing, 9:16 or split layout, captions, text, b-roll, music and sound effects, loudness to −14 LUFS |
| `motion` | an HTML page rendered in a pinned headless Chrome, frame by frame, to MP4 |
| `music` | background music written as code, rendered with Web Audio in the same Chrome |
| `export` | a project as FCPXML 1.10 and OpenTimelineIO, for Final Cut, Resolve or Premiere |
| `sync` | lines up recordings of one take by their sound, for multicam |
| `track` | follows a box through a video, for a mask that moves with its subject |
| `status` | what's installed |
| `dictionary_list`, `dictionary_add` | names to spell right |

`mockingbird transcribe`, `dictionary`, `models` and `status` are the same
functions as plain commands.

## 6. Transcription

`transcribe` and `captions` decode the file with ffmpeg to 16 kHz mono, find
speech with Silero VAD, cut it into chunks of up to 30 seconds, and send
each to a whisper-server started for that call on a free port. Word times
come back per chunk and are offset to the file. Names are then fixed from
the dictionary: a `heard => term` entry replaces that exact phrase, and any
stretch of one to three words that sounds like a term (a consonant skeleton
compared by edit distance, `packages/store/src/dictionary.ts`) is replaced
by it.

The model is `MOCKINGBIRD_ASR_MODEL` if set, else the one
`mockingbird models use` saved in `data.db`, else `large-v3` Q5_0, else the
best earlier default that's downloaded. `MOCKINGBIRD_LANGUAGE` sets the
language (default `en`, or `auto`), and `models use --language` a model per
language. [MODELS.md](./MODELS.md) has the
measurements behind the default.

A project's words go through a cache instead (`sourceWords` in
`apps/daemon/src/mcp.ts`): each source is heard over the stretches its
clips use, two seconds of padding either side, and kept in
`~/.mockingbird/cache/words/` with the stretches it covers, so the next call
hears only what's new. That whisper-server runs with DTW timestamps, and
`align` places each word between the pauses `silencedetect` measured
around its DTW point. Whisper's own word times drift up to half a second
over a 30-second window, too far to cut on (#160).

## 7. Rendering

`render` builds one ffmpeg filter graph from its parameters: each clip is
its own input, the source opened at the clip's start (`-ss`) and read for
its length (`-t`), so only what's kept is decoded. Then a crop and scale per
clip for framing and zoom (or two crops stacked for a split), `concat`,
overlays for b-roll, then the captions and text as PNG overlays drawn by
`packages/captions` in the pinned Chrome, and an audio graph that mixes music and
effects under the speech with sidechain ducking. When there's anything to mix,
the speech is measured first and raised to −14 LUFS before the mix (#212), so
a sound's `volume` and the duck's threshold mean the same on a quiet
recording as on a loud one. The sound is written
uncompressed, then `level` brings it to −14 LUFS: it measures the file,
measures again through a 4x-oversampled limiter at −2 dB (peaks stay under
−1.5 dBTP after AAC), corrects the gain once, and copies the picture into
the final MP4 without encoding it again. `motion`'s sound mix goes through
the same step.
It never overwrites a file.

Each input costs a decoder, about 23 MB at 1080p, so one pass opens at most
100 clips (`CLIPS_PER_PASS`). More are cut and joined in batches of 100,
encoded near-lossless (x264 CRF 10, PCM sound), joined with the concat
demuxer, and then given the overlays, sound and loudness in one last pass.
Measured on an M3 with a 96-clip edit of a 908 s 1080p60 recording
(#137): 152.9 s with one trimmed input, 63.4 s seeking, 103.1 s in two
batches.

**Which ffmpeg (#154): the system one.** mockingbird runs whatever `ffmpeg`
is on the `PATH` (Homebrew, apt, winget) and ships none. A build with x264
is GPL, so we can't put one in the product. An LGPL build we could download
would have to encode with the OS's hardware encoder instead, and on the same
96-clip edit (389 s of 1080p60, Apple M3, VMAF against a lossless render of
the same cut) that loses on speed, size and quality:

| Encoder | Render | Video size | VMAF |
|---|---|---|---|
| x264 CRF 18 `veryfast` (today) | 64.0 s, 61.5 s | 51 MB | 95.6 |
| VideoToolbox H.264 `-q:v 65` | 121.6 s, 120.9 s | 139 MB | 94.6 |

Encoding the lossless cut alone, VideoToolbox H.264 at x264's bitrate
(867 kb/s) took 109.6 s against x264's 45.5 s and scored 73.8 against 95.0.
HEVC VideoToolbox at that bitrate scored 83.8 in 120.8 s. OpenH264, the
other LGPL option, isn't in Homebrew's build and wasn't measured. The cost of
using the system ffmpeg is that its version differs between machines, so
`doctor` has to check for the encoder and filters the engine uses
(`libx264`, `sidechaincompress`, `aevalsrc`, `ebur128`, `alimiter`).

**Stream copy (#166).** When nothing is drawn over the picture (no
captions, text or inserts), there's no split or draft, and no clip has a
transition, a J or L cut or a speed, `render` copies what it can instead
of encoding it. That needs a source in H.264 yuv420p at the output's size
and rate, with every frame on that rate's grid. Each unzoomed clip keeps
the whole groups of pictures inside it: from its first closed keyframe to
its last, copied as they are. Only the frames before the first and after
the last are encoded, with zoomed clips encoded whole. All of those are one
x264 stream with an IDR forced at each piece, split there with the segment
muxer. x264 numbers its parameter sets 1 (`sps-id=1`), so they never
overwrite the source's 0 where pieces meet. ffmpeg and AVFoundation both
decode every frame. The sound is cut to the same whole frames, mixed and
levelled as before. Each piece's frame count is checked, and any failure
falls back to encoding everything. Copies come from the first clip's source
only. On the v2 edit (96 clips averaging 4 s, keyframes every 1.95 s), 57%
of frames are copied: 72.5 to 90.9 s became 49.7 to 51.5 s on a loaded M3.
Ten 35 s clips from the same recording went from 57.4 s to 12.4 s.
Copied frames are bit-identical to the source.

**Segment cache (#165).** A project's render (`segmented` in `mcp.ts`) is
cut into segments of whole clips: one ends at the first clip edge once it's
10 s long or holds `CLIPS_PER_PASS` clips, but never where a transition
joins two clips or an insert plays across the edge (`segments`). Each
segment is rendered on its own with its part of the captions and texts over
it, in x264 CRF 18 with float sound, and kept as `<key>.mkv` with its length
in `<key>.seconds` in `~/.mockingbird/cache/segments/`. The key is made of its clips (each
source by path, size and modified time, a cached proxy or overlay by path alone,
as its name says what made it and a use sets its time), the captions and texts by their words and times, the inserts, the size, rate and split, the Chrome that
draws the text, and the code of `mcp.ts`, `effects/` and the captions
package. Text is keyed by its words, not its pixels: Chrome's antialiasing
varies a little with the line it drew before. The segments are joined by the
concat demuxer without encoding again. A segment's overlays are timed from
where concat puts it, the lengths of the segments before it, not the
timeline's time. The sounds are then mixed under the joined speech, and the
loudness is levelled over the whole video, as before. A project with nothing
drawn over it and every clip as recorded keeps #166's stream copy instead,
since copying beats encoding. `soundOnly: true` doesn't use the cache. A draft keeps its own segments in `cache/segments-draft/` (#587), each scaled and encoded as a draft, so the join still copies. A clip is keyed by its stretch, and so is a large source's proxy, so a trim renders only that clip's segment again; on an 88 s cut, a draft after a trim took 3.1 s instead of 7.6 s. A long clip is cut into pieces on its source's 10 s grid (`render/pieces.ts`, #567) when it renders the same in pieces (its own speed, a still frame, no transition or J/L cut, only effects that do the same to every frame), so a text over a minute-long clip renders only its 10 s again. Each piece is a segment of its own and has exactly the frames the whole clip has there: each cut is half way between two frames and each piece is capped at its frame count, so the picture can't drift from the sound at a join. That needs a source at one frame rate throughout, the output's. A phone's video often says 30/1 against an average of 29.998 with every frame on the 30 a second it says, a tick of its 1/600 s clock off at most: `probe` reads such a file's frame times once (kept in `cache/grids/`), and if every one is within a quarter frame of its place, one to a place, none missing, its rate is 30 and it's cut too (#622). A file the engine just wrote, probed only for its length, isn't read (#626). One missing frame where a piece starts moves every frame after it, so a screen recording, which drops frames when nothing moves, renders whole. A clip too short to cut keeps the frames its pieces would have, and a last piece that would come up a frame short of the whole reads its picture a frame past `to`, its sound still ending there, so a trim doesn't decide whether a clip is cut. Each drawn caption line is kept in `cache/captions/`, keyed by its page, the Chrome and the fonts, so only a changed line is drawn and Chrome starts only then: a draft of a 75 s clip with 120 lines took 2.2 s after a text change instead of 11.3 s.

Measured on a loaded M3 (load 5 to 10) with the v2 edit (96 clips, 389 s
of 1080p60) and four texts:

| Render | Time |
|---|---|
| Today's render, no cache | 72.8 s, 78.2 s |
| First render, filling the cache (28 segments) | 81.9 s |
| Again, nothing changed (28 of 28 reused) | 11.3 s |
| One text changed (26 of 28 reused) | 16.4 s |

Against today's render of the changed project, compared frame by frame,
every frame matches at 44 dB PSNR or better except one at 31 dB; both have
23,311 frames, the text appears and goes on the same frames, and loudness is
−14.4 against −14.3 LUFS. The cache took 214 MB for this edit, most of it
the float sound. It's held to 2 GB ([§8](#8-state)); deleting the folder is safe.

A project (`packages/timeline`) compiles into the same inputs: each clip
with its own source, everything laid over the cut timed in the finished
video from the clip it's on, and captions made with `wordCaptions` from each
source's words. Its clips can differ in size and frame rate, so each is
cropped to the project's shape, scaled to its size and set to its rate
before `concat`, and a clip from a source with no sound gets silence
(`aevalsrc`). The package does no I/O beyond reading and writing the
project file; probing and rendering stay in the engine.

`motion` runs in a separate Bun process with the network denied
(`apps/daemon/src/motion/runner.ts`): under `sandbox-exec` on macOS, in a
network namespace (`unshare -rn`) on Linux where one can be made, and with
Chrome's own blocking alone on Windows (`noNetwork` in
`packages/motion/src/sandbox.ts`).

`music` uses the same sandboxed process and Chrome:
`packages/motion/src/music.ts` opens the generator module as a file page,
seeds `Math.random`, has the module schedule its sound on an
`OfflineAudioContext`, renders it, and reads the samples back over the
DevTools pipe ten seconds at a time into a float WAV. The engine then
levels it to −14 LUFS.

An HTML page is rendered by `packages/motion/src/html.ts` in the pinned
chrome-headless-shell, started from that sandboxed process, so the sandbox
covers Chrome too. It's driven over the DevTools protocol on a pipe
(`--remote-debugging-pipe`), so no port is opened. Each tab gets a script
before the page's own that freezes the page's clocks and steps them frame
by frame (`pageClock`). Frame `i` is captured by tab `i mod n` as a PNG with
transparency, and ffmpeg gets the frames in order and lays them over the
video or over black. Every tab steps through every frame and captures only
its own, so all tabs have the same history: an animation a page starts at
frame 40 starts at frame 40 in every tab.
A project's clips can also change speed (`setpts`, `atempo`), move
(`perspective`, evaluated every frame from the frame number, after `fps`),
and come in with a transition: then the clips are joined one at a time,
`xfade` and `acrossfade` where there's a transition and `concat` where
there isn't, each step set back to one timebase (`settb`), which `xfade`
needs.

## 8. State

Nothing runs unless the user starts it. Each command and each MCP server is its own
short-lived process. The workspace's server is the one that stays up, for as long as its window is open.

| What | Where | Written by |
|---|---|---|
| Dictionary, settings | `~/.mockingbird/data.db` ([DATABASE.md](./DATABASE.md)) | any mockingbird process (WAL, 5 s busy timeout) |
| Models | `~/.mockingbird/models/` | `mockingbird models pull` |
| Headless Chrome | `~/.mockingbird/bin/chrome-headless-shell-<version>/` | `mockingbird models pull chrome` |
| Word cache: each source's words and pauses | `~/.mockingbird/cache/words/` | `transcribe(project)`, `edit`'s `cut_words`, `render(project)` with captions |
| Draft proxies: 720-line copies of the stretches of 4K sources a project uses | `~/.mockingbird/cache/proxies/`, held to 1 GB | `render(project, draft: true)` |
| Overlays: a project's HTML pages rendered with their transparency | `~/.mockingbird/cache/overlays/`, held to 2 GB | `render(project)` with an overlay |
| Music beds: a project's generated sounds | `~/.mockingbird/cache/music/`, held to 512 MB | `render(project)` with a generator |
| Segments: a project's render in pieces of about 10 s | `~/.mockingbird/cache/segments/`, held to 2 GB; a draft's in `cache/segments-draft/`, held to 1 GB; their drawn caption lines in `cache/captions/`, held to 256 MB; whether a video's frames are on its stated rate, a byte a file, in `cache/grids/`, held to 1,000 files | `render(project)`, and with `draft: true` |
| Subject masks: MODNet's matte of a clip's stretch, as grey video | `~/.mockingbird/cache/masks/`, held to 512 MB | `render` with a `subject` mask |
| Renders, stills | beside the source, or a temp folder for stills | `render`, `motion`, `frames` |

`MOCKINGBIRD_HOME` moves `~/.mockingbird`. Baked grade LUTs, 1 to 8 MB each, are kept in `cache/grades/`, held to 256 MB (#620). A render cache folder over its cap loses its least recently used entries when a render ends, never one used in the last hour, since every thread's engine shares it; `install/cache.ts` has the sizes and why (#586). Words are never trimmed.

## 9. Everything is local

- **No cloud model.** Transcription runs in whisper-server, bound to
  `127.0.0.1`. The agent's model is the agent's business: what a tool
  returns goes wherever that agent sends it ([MCP.md](./MCP.md#where-your-text-goes)).
- **No telemetry, no analytics, no crash reporting.** If opt-in usage stats
  are ever added, they're off by default and asked for separately from
  setup.
- **No account, no login, no license server.**
- **The only network activity is a download the user runs**
  (`mockingbird models pull`, `models pull chrome` for the headless
  Chrome and its fonts, and `models pull modnet` for subject masks), which names each URL and checks each file's sha256. On Linux and
  Windows `models pull` also downloads whisper.cpp's own whisper-server
  build (release b5454, pinned sha256) into `~/.mockingbird/bin`.
  `mockingbird setup` runs the same downloads, all but MODNet, only after showing their size
  and hosts and getting a yes, and asks before `brew install` for a missing
  ffmpeg, whisper-cpp or tesseract (Homebrew fetches and checks those itself).
  mockingbird never checks for updates.
- **`mockingbird mcp` opens no port.** It speaks over stdin and stdout to the agent that started it. The workspace's
  server binds `127.0.0.1` and wants a token; it binds another address only once the user turns remote access on.
- **An agent's motion script or page can't reach the network.** Chrome
  resolves no host name, sends everything else to a proxy on the discard
  port, and fails every request but a local file at the browser, for every
  tab (pages, captions, music), on every OS. Around that,
  the runner starts under `sandbox-exec` with `deny network*` on macOS, and
  in a network namespace on Linux where the kernel allows one.

The installers run `models pull chrome` after `models pull`, and
`mockingbird setup` offers it when Chrome is missing; either way a failed
Chrome download only warns, since transcribe and render work without it.

## 10. Repository layout

```
mockingbird/
├── apps/
│   ├── daemon/src/          the engine (the name predates the pivot)
│   │   ├── cli.ts · install/   every command · the install report (`status`), `models pull` and the pinned downloads
│   │   ├── mcp/ · mcp.ts · screen/   the MCP server · the tools not yet moved · screen recording
│   │   ├── inspect/         `frames`, `scenes`, `scopes`, `pauses`, `measure`, `audio_stats`, `sync`, `track`
│   │   ├── transcript/      `transcribe`, `dictionary_list`, `dictionary_add`; the word cache; `mockingbird dictionary`
│   │   ├── clock.ts         `[mm:ss]` and `[mm:ss.cc]` times, shared by the tools
│   │   ├── guide.ts         the plugin's playbooks, served by `guide`
│   │   ├── motion/runner.ts   runs a motion script or page in its own process
│   │   ├── transcribe.ts    `mockingbird transcribe`
│   │   ├── record.ts        `mockingbird record`, the mic through ffmpeg
│   │   ├── models.ts        `mockingbird models` and `models use`
│   │   ├── runtime.ts       model lookup, VAD + whisper-server startup
│   │   ├── setup.ts         `mockingbird setup` and `doctor`
│   │   ├── agents.ts        the coding agents' MCP configs, read and added to
│   │   ├── uninstall.ts     `mockingbird uninstall`
│   │   ├── retire.ts        removes what dictation left on a Mac (§13)
│   │   └── agent.ts         stub launchd still runs on upgraded Macs
│   └── cli/                 `mockingbird`, the Go command
├── packages/
│   ├── audio/               file decoding through ffmpeg, WAV, PCM helpers,
│   │                        levels, the speech band, tempo, sections
│   ├── vad/ · agents/       Silero ONNX wrapper · the user's agent CLIs, one interface
│   ├── matte/               MODNet ONNX wrapper: a frame's subject matte
│   ├── asr/                 whisper-server adapter, word diff (WER)
│   ├── captions/            SRT parsing, captions drawn as HTML in Chrome
│   ├── motion/              HTML pages and Web Audio music in headless Chrome,
│   │                        to MP4 and WAV
│   ├── timeline/ · versions/   project files: format, checks, edit ops, outline, changes in words · a project folder's versions and threads, on git
│   ├── video/               source metadata, frame timing and decoding
│   └── store/               data.db, the dictionary's parsing and name matching
├── plugin/                  the Claude Code plugin: skills, the reviewer agent,
│                            the motion kit, templates, sound effects, research
├── .claude-plugin/ · mcpb/   the marketplace file that points at plugin/ · the Claude Desktop bundle's manifest and icon
├── bench/                   Whisper model comparison over a synthetic corpus; the colour bench
├── scripts/                 install.sh, fixture generation, the bundle's packer
└── .github/workflows/       ci.yml, release.yml
```

Two rules, load-bearing (all the import rules and the domain map: [STRUCTURE.md](./STRUCTURE.md)):

1. `packages/*` never imports from `apps/*`.
2. Platform-specific code stays inside `packages/*` (`audio`, `captions`,
   `motion`) so the Linux and Windows ports in step 4 touch those and
   nothing else.

## 11. Packaging

The engine ships as source and runs on Bun. `bun build --compile` isn't used
yet: it embeds the `onnxruntime-node` addon but not the
`libonnxruntime.1.dylib` it links against, so VAD fails at runtime.

The `mockingbird` command is a Go binary from `apps/cli`. It finds the engine
through `MOCKINGBIRD_ROOT` or by walking up from its own path, and replaces
itself with `bun apps/daemon/src/cli.ts <args>`.

## 12. Distribution

- **Homebrew:** `brew install nirjharbhattacharjee/mockingbird/mockingbird`.
  The formula downloads the release's source tarball, checks its sha256,
  runs `bun install --production` into `libexec`, builds the Go command with
  Homebrew's `go`, and writes a shim that sets `MOCKINGBIRD_ROOT`.
- **`install.sh`:** `curl -fsSL …/releases/latest/download/install.sh | bash`.
  Installs Bun, whisper-cpp and ffmpeg with Homebrew, clones the repo at the
  newest release tag on `main`, downloads that release's Go binary and checks
  it against `checksums.txt`, runs `models pull`, and writes
  `~/.local/bin/mockingbird`. Each step logs to `~/.mockingbird/logs/`.
  On Linux there's no Homebrew: git and ffmpeg come from the system's
  package manager (it stops and says which are missing), Bun from its own
  release with a pinned sha256, and whisper-server from `models pull`.
- **`install.ps1`** (Windows x64): `irm …/releases/latest/download/install.ps1 | iex`.
  Installs Git and ffmpeg with winget, Bun from its release (pinned sha256),
  clones the repo at the newest release tag, runs `bun install` and
  `models pull`, downloads `mockingbird-windows-x64.exe` and checks it, and
  writes `~/.mockingbird/bin/mockingbird.cmd`, which it adds to the user's
  PATH. The command runs the engine as a child there, since Windows can't
  replace a process.
- **From a clone:** `bun install`, then `bun apps/daemon/src/cli.ts`.

Updating is always something the user runs: the install command again, or
`brew upgrade`.

Release binaries are only ad-hoc signed (Go's linker does it), not signed
with a Developer ID or notarized: that needs a paid certificate the
maintainer doesn't have yet. Neither install path hits Gatekeeper, because
`curl` and Homebrew don't set `com.apple.quarantine`. Only a browser
download does; the [user guide](./README.md#apple-could-not-verify-mockingbird)
explains what that looks like and the way past it.

## 13. Upgrading from dictation

v0.3.2 and earlier installed a launchd agent
(`~/Library/LaunchAgents/com.mockingbird.agent.plist`) that ran
`apps/daemon/src/agent.ts` through a copy of bun in
`~/.mockingbird/bin/mockingbird.app`, and `mockingbird fn` may have changed
the system Fn setting. After an upgrade, `agent.ts` is a stub: the next time
launchd starts it, it calls `retireDictation()` (`retire.ts`), which puts the
Fn setting back from `~/.mockingbird/fn-key.json`, removes the app and the
plist, and boots the agent out. `install.sh` and `mockingbird uninstall` call
the same function. The old `data.db` is migrated: its words stay, learned
ones included, and the dictation tables go ([DATABASE.md](./DATABASE.md)).

**When the stub goes:** `agent.ts`, `retire.ts` and the `retire` step in
`install.sh` and `mockingbird uninstall` stay in every 0.x release and are
deleted in v1.0.0. A Mac that skips straight from v0.3.2 to v1.0.0 would keep
a launchd agent pointing at a missing file and a changed Fn setting, so the
v1.0.0 release notes tell anyone on v0.3.2 or earlier to install v0.4.2
first (it retires dictation on install), or to run
`launchctl bootout gui/$(id -u)/com.mockingbird.agent`,
`rm ~/Library/LaunchAgents/com.mockingbird.agent.plist`,
`lsregister -u ~/.mockingbird/bin/mockingbird.app` (from
`/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/`)
and `rm -rf ~/.mockingbird/bin/mockingbird.app ~/.mockingbird/fn-key.json`,
then set "Press 🌐 key to" back in System Settings → Keyboard. Without the
last `rm`, a later 0.x install would put the old Fn setting back over it.

## 14. CI/CD pipeline

**`ci.yml`**, on pull requests and pushes to `main` and `staging` (a newer
push cancels a PR's older run; macOS runners are scarce, so a PR gets one):

1. `check` (macOS): `bun install --frozen-lockfile`, `bun run typecheck`,
   `bun run lint` (Biome), `bun test`. `web` (macOS, Linux, Windows) runs the
   page's Chrome, fonts and motion-network tests; the others need local
   models (`bun run test:integration`).
2. `cli` (Linux): `gofmt`, `go vet`, `go test -race` in `apps/cli`.
3. `check-other` (Linux, Windows) runs the same checks and fails the run;
   `cli-other` (Windows) doesn't yet. [CONTRIBUTING.md §8](../CONTRIBUTING.md#on-linux-and-windows) lists what each OS skips.
4. `transcribe-other` (Linux x64 and arm64, Windows): `models pull
   whisper-server`, base.en, the whisper-server and transcribe tests.
   `bundle` (all OSes, not required): a render through the `.mcpb`.
5. `dco` (pull requests): every commit carries a `Signed-off-by` line for
   its author ([CONTRIBUTING.md §11](../CONTRIBUTING.md#11-contributor-licensing--dco-not-a-cla)).

**`release.yml`**, on a `v*.*.*` tag (the `production` environment) or a
push to the `staging` branch (the `staging` environment, #205):

1. Refuse a tag that isn't on `main` (tags only).
2. Rerun the checks on the tagged commit.
3. Build `apps/cli` for macOS (arm64, x64), Linux (x64, arm64) and
   Windows (x64), as `mockingbird-<os>-<arch>`, with the tag built in.
4. Pack the source (`git archive`) and the tested `.mcpb`, and write the
   sha256 of both, the binaries and both installers to `checksums.txt`.
5. Create the GitHub Release with those files. A tag with a `-` is a
   prerelease, which the installer only takes with `MOCKINGBIRD_CHANNEL=beta`
   and the tap never does.
6. Open a PR on `NirjharBhattacharjee/homebrew-mockingbird` with the new
   `url` and `sha256` (needs the `TAP_TOKEN` secret; not for prereleases or
   staging).

A push to `staging` publishes steps 2 to 5 as a prerelease tagged
`staging-<sha>`, never marked latest, and deletes the staging prerelease
before it. `MOCKINGBIRD_CHANNEL=staging` makes the installers check out the
head of `staging` and download its command by that tag (or build it with Go
while the build is still running). Each build has its own tag because moving
one tag would make `git fetch --tags` fail in every clone that has it. Each
environment deploys only from its own refs: `production` from `v*` tags,
`staging` from the `staging` branch.

**`install.yml`**, on a pull request that changes an installer or what it
runs: `install.sh` on clean Linux x64 and arm64 runners and `install.ps1`
on Windows (PowerShell 5.1), from the clone, then `mockingbird status`.

**Production is a release from `main`; staging is the `staging` branch,**
where open PRs are merged together to be tried for a few days. Rulesets require a pull
request, squash merges, green `check` and `cli`, and resolved threads on
`main`, and let only an admin create a `v*` tag.

## 15. Roadmap

From [#134](https://github.com/NirjharBhattacharjee/mockingbird/issues/134), each step shippable on its own:

1. ~~Delete dictation~~ (#135).
2. Render speed on today's engine: hardware encoding, parallel segments.
3. Plugin and install: mockingbird-studio moves into `plugin/`; `setup`, `doctor`, `record`, `guide` over MCP; model and language per call.
4. Linux and Windows.
5. The timeline: `project.json` and edit verbs.
6. Render pipeline: segment cache, smart stream copy, proxies.
7. The HTML motion engine in a pinned headless Chrome, and Web Audio music.
8. Effects catalog, phase 1: color, scopes, transitions, speed, audio cleanup.
9. Effects catalog, phase 2: keying, masks, stabilization; FCPXML and OTIO export.
10. Self-hosted cloud.
11. Effects catalog, phase 3: tracking, AI masks, multicam.
12. The workspace ([WORKSPACE.md](./WORKSPACE.md), [#367](https://github.com/NirjharBhattacharjee/mockingbird/issues/367)).

## 16. Known gaps

- **`record` is macOS only for now.** Transcription, `render` (captions and
  texts included, drawn in Chrome), `motion` and the other commands work on
  Linux and Windows.
- **No compiled engine** ([§11](#11-packaging)): Bun has to be installed.
- **One render call per edit.** Any change re-renders everything (step 5).
- **The agent sees a few stills, not the video.** Tool outputs stay small so
  an edit doesn't use up the user's subscription; token cost per edit isn't
  measured yet.
- **No eval** of edit quality: pacing, caption accuracy, reviewer pass rate.

## 17. Versioning & how this doc evolves

- A PR that changes architecture, data handling, a model or a tool updates
  the matching doc (this one, [SECURITY_PRIVACY.md](./SECURITY_PRIVACY.md),
  [MODELS.md](./MODELS.md), [DATABASE.md](./DATABASE.md), [MCP.md](./MCP.md), [WORKSPACE.md](./WORKSPACE.md))
  in the same PR, and adds a changelog row here when it changes this one.
- Releases follow semver on the git tag. The `0.x` series can still change
  any tool's parameters; the timeline in step 5 will.
