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
(`apps/daemon/src/guide.ts`).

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
   and no permission prompt: feed it a file, assert on the output. The one question the engine asks, the user's yes to a look or a video's graphics (MCP elicitation, #321, #964), is drawn by the client, and without it the tool still runs.
5. **Degrade, don't break.** A missing piece narrows what works instead of
   stopping everything: no dictionary means names come out as heard, no
   Chrome means captions through ffmpeg's `subtitles` filter or a sidecar
   `.srt`.
6. **Facts, not direction.** Tools and the text they send give facts, limits
   and measurements. They don't choose a look, a pace or an order of work (#965).

## 3. Technology stack

| Concern | Technology | Runs as |
|---|---|---|
| Engine | TypeScript on **Bun** ≥ 1.4, Bun workspaces | our process |
| Command | **Go** ≥ 1.26, `apps/cli` | one compiled binary |
| Decoding, cutting, mixing, encoding | the system's `ffmpeg` (Homebrew, apt, winget), never a copy we ship: a build with x264 is GPL ([#154](https://github.com/NirjharBhattacharjee/mockingbird/issues/154)) | subprocess |
| Speech detection | Silero VAD via `onnxruntime-node` | native module in-process |
| Speech-to-text | `whisper.cpp`'s `whisper-server` (Homebrew's on macOS, a pinned CPU build from `models pull` on Linux and Windows), default model `large-v3` Q5_0 | subprocess, HTTP on a free `127.0.0.1` port per call |
| Captions | HTML in the pinned chrome-headless-shell, screenshotted to PNGs that ffmpeg overlays | subprocess, under the no-network sandbox |
| Motion graphics | HTML pages in a pinned chrome-headless-shell, driven over the DevTools protocol; WebGL and WebGPU on the GPU on macOS, the rest in software ([MCP_MOTION.md](./MCP_MOTION.md)) | subprocess, under the no-network sandbox |
| Storage | `bun:sqlite` (`data.db`: the dictionary and settings) | in-process |
| Agent protocol | MCP, JSON-RPC over stdin/stdout | `mockingbird mcp` |
| Tests | `bun run test`, `go test` | — |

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

The MCP server (`apps/daemon/src/mcp/`) serves the product's surface: each domain's `tools.ts`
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
`apps/daemon/src/transcript/words.ts`): each source is heard over the stretches its
clips use, two seconds of padding either side, and kept in
`~/.mockingbird/cache/words/` with the stretches it covers, so the next call
hears only what's new. That whisper-server runs with DTW timestamps, and
`align` places each word between the pauses `silencedetect` measured
around its DTW point. Whisper's own word times drift up to half a second
over a 30-second window, too far to cut on (#160).

## 7. Rendering

See [RENDER.md](./RENDER.md): the filter graph, the system ffmpeg, stream copy, the segment cache and the motion sandbox.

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
| Whole copies of MPEG-TS footage, which has no index to seek by (#900) | `~/.mockingbird/cache/streams/`, held to 4 GB | whatever first reads its picture: `render`, `frames`, `scenes`, a still in the workspace |
| Overlays: a project's HTML pages rendered with their transparency | `~/.mockingbird/cache/overlays/`, held to 2 GB | `render(project)` with an overlay |
| Music beds: a project's generated sounds, and a copy of looped music with the holes in its sound filled | `~/.mockingbird/cache/music/`, held to 512 MB | `render(project)` with a generator; `render` and `motion` with looped music that has a hole |
| Segments: a project's render in pieces of about 10 s | `~/.mockingbird/cache/segments/`, held to 2 GB; a draft's in `cache/segments-draft/`, held to 1 GB; their drawn caption lines in `cache/captions/`, held to 256 MB; whether a video's frames are on its stated rate, or the rate they run at, a few bytes a file, in `cache/grids/`, held to about 1,000 files | `render(project)`, and with `draft: true` |
| Subject masks: MODNet's matte of a clip's stretch, as grey video | `~/.mockingbird/cache/masks/`, held to 512 MB | `render` with a `subject` mask |
| Renders, stills | beside the source, or a temp folder for stills | `render`, `motion`, `frames` |

`MOCKINGBIRD_HOME` moves `~/.mockingbird`. Baked grade LUTs, 1 to 8 MB each, are kept in `cache/grades/`, held to 256 MB (#620); a drag in the Colour tab keeps none (#891). A render cache folder over its cap loses its least recently used entries when a render ends, never one used in the last hour, since every thread's engine shares it; `install/cache.ts` has the sizes and why (#586). Words are never trimmed.

## 9. Everything is local

- **No cloud model.** Transcription runs in whisper-server, bound to
  `127.0.0.1`. The agent's model is the agent's business: what a tool
  returns goes wherever that agent sends it ([MCP.md](./MCP.md#where-your-text-goes)).
- **No telemetry, no analytics, no crash reporting**, ours or that of what we
  run on, which `packages/privacy` turns off. Opt-in usage stats, if ever
  added, are off by default and asked for separately from setup.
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
│   │   ├── cli.ts · install/   every command · the install report (`status`), `mockingbird models`, `models pull` and the pinned downloads
│   │   ├── mcp/ · screen/   the MCP server · screen recording
│   │   ├── render/          `render`, `music`: the cut, the filter graph, loudness, caches
│   │   ├── inspect/         `frames`, `scenes`, `scopes`, `pauses`, `measure`, `audio_stats`, `sync`, `track`
│   │   ├── transcript/      `transcribe`, `dictionary_list`, `dictionary_add`; the word cache; `mockingbird dictionary`
│   │   ├── clock.ts         `[mm:ss]` and `[mm:ss.cc]` times, shared by the tools
│   │   ├── guide.ts         the plugin's playbooks, served by `guide`
│   │   ├── motion/runner.ts   runs a motion script or page in its own process
│   │   ├── transcribe.ts    `mockingbird transcribe`
│   │   ├── record.ts        `mockingbird record`, the mic through ffmpeg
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
│   ├── matte/ · privacy/    MODNet and YuNet ONNX wrappers: a frame's subject matte, its faces · turns off other makers' telemetry
│   ├── asr/                 whisper-server adapter, word diff (WER)
│   ├── captions/            SRT parsing, captions drawn as HTML in Chrome
│   ├── motion/              HTML pages and Web Audio music in headless Chrome,
│   │                        to MP4 and WAV
│   ├── timeline/ · versions/   project files: format, checks, edit ops, outline, changes in words · a project folder's versions (the edit and the pictures its pages show) and threads, on git
│   ├── video/               source metadata, frame timing and decoding
│   └── store/               data.db, the dictionary's parsing and name matching
├── plugin/                  the Claude Code plugin: skills, the reviewer agent,
│                            the motion kit, templates, sound effects, research
├── .claude-plugin/ · mcpb/   the marketplace file that points at plugin/ · the Claude Desktop bundle's manifest and icon
├── bench/, evals/           Whisper model comparison and the colour bench; checks on a finished render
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

The desktop app is packed apart, by electron-builder in `apps/desktop`'s dev
dependencies: a dmg, a Windows installer and an AppImage, unsigned and never
published ([WORKSPACE.md §6](./WORKSPACE.md)).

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

**`ci.yml`**, on pull requests and pushes to `main` and `staging` (a newer push
cancels a PR's or staging's older run; a PR takes one macOS runner, a push two):

1. `check` (macOS): `bun install --frozen-lockfile`, `bun run typecheck`,
   `bun run lint` (Biome), `bun run test`. `web` (macOS, Linux, Windows) runs the
   page's Chrome, fonts and motion-network tests, and on macOS (pushes only)
   what `bundle`, `desktop` and `cli` test; the rest need local models.
2. `cli` (Linux): `gofmt`, `go vet`, `go test -race` in `apps/cli`.
3. `check-other` (Linux, Windows) and `cli-other` (Windows) run the same. [CONTRIBUTING.md §8](../CONTRIBUTING.md#on-linux-and-windows) lists what each OS skips.
4. `transcribe-other` (Linux x64 and arm64, Windows): `models pull
   whisper-server`, base.en, the whisper-server and transcribe tests.
   `bundle`, `desktop` (Linux, Windows): the `.mcpb` and window smoke tests.
5. `dco` (pull requests): every commit carries a `Signed-off-by` line for
   its author ([CONTRIBUTING.md §11](../CONTRIBUTING.md#11-contributor-licensing--dco-not-a-cla)).

**`release.yml`**, on a `v*.*.*` tag (the `production` environment) or for
`staging` (its own environment, #205), started by `ci.yml` once `check` passes. A
PR that changes the file runs `build` (1 to 4); only `publish` (5) can write:

1. Refuse a tag that isn't on `main`, or whose commit has no passing `check` from
   a push (`checked`, #1052). Once `check` passes, re-run the release's failed jobs.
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

For `staging`, steps 2 to 5 publish its newest commit as a prerelease tagged
`staging-<sha>`, never marked latest, and delete the one before it. If `check`
failed or got no machine, nothing changes: `gh run rerun <ci run> --failed` runs it
again, then publishes. `MOCKINGBIRD_CHANNEL=staging` makes the installers check out
`staging`'s head and download its command by that tag (or build it with Go until
it's out). Each build has its own tag, as moving one would make `git fetch --tags`
fail in every clone that has it. `production` deploys only from `v*` tags.

**`install.yml`**, on a pull request that changes an installer or what it
runs: `install.sh` on clean Linux x64 and arm64 runners and `install.ps1`
on Windows (PowerShell 5.1), from the clone, then `mockingbird status`.

**Production is a release from `main`; staging is the `staging` branch,**
where open PRs are merged together to be tried for a few days. Rulesets require a pull
request, squash merges, green `check`, `cli` and `dco`, and resolved threads on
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
- **The agent sees a few stills, not the video.** Tool outputs stay small so an edit doesn't use
  up the user's subscription; token cost per edit isn't measured yet.
- **Evals measure the file, not the edit** ([evals/](../evals/README.md)): no pacing or process score.

## 17. Versioning & how this doc evolves

- A PR that changes architecture, data handling, a model or a tool updates
  the matching doc (this one, [SECURITY_PRIVACY.md](./SECURITY_PRIVACY.md),
  [MODELS.md](./MODELS.md), [DATABASE.md](./DATABASE.md), [MCP.md](./MCP.md), [WORKSPACE.md](./WORKSPACE.md))
  in the same PR.
- Releases follow semver on the git tag. The `0.x` series can still change
  any tool's parameters; the timeline in step 5 will.
