<h1 align="center">
  <a href="https://mockingbirdvoice.org"><img src="docs/assets/wordmark.png" width="420" alt="mockingbird"></a>
</h1>

<p align="center">
  <strong>The video editor you talk to.</strong><br>
  Say what you want, and your AI agent cuts, captions, grades and renders your footage on your own computer.<br>
  Free and open source, for macOS, Linux and Windows.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#what-to-ask-for">What to ask for</a> ·
  <a href="#every-tool">Every tool</a> ·
  <a href="https://mockingbirdvoice.org/docs">Docs</a> ·
  <a href="https://mockingbirdvoice.org">Website</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/editor-mocha.webp">
  <img src="docs/assets/readme/editor-latte.webp" alt="The editor with a finished trailer: the request in the chat, the film beside it with the caption Scales!, and 21 clips with their voices and music on the timeline">
</picture>

> [!NOTE]
> **The window in this picture comes with the next release.** Version 1.0.0, the
> one you can install today, has no window. It gives the agent you already use
> 27 editing tools, and you ask for the edit there. The next release adds the
> window and five colour tools.

## One request, one trailer

> Cut a 40 second trailer from Sintel for YouTube. Open on the old man and the
> girl talking by the fire, build through the city and the chase, and finish on
> the dragon. Keep their own voices, add word-by-word captions, and put a big
> title at the end.

![Six moments of the finished trailer: the talk by the fire with its caption, the city, the chase, the dragon, the girl's face, and the title SINTEL in glowing letters](docs/assets/readme/sintel-trailer.webp)

That one request was all it took. Through mockingbird, Claude Code heard the 15
minute film's words, looked at 318 stills before its first cut, and had a draft
ready in **8 minutes and 35 seconds** on a Mac with Apple silicon. It made four
drafts in all, and fixed three mistakes it found in its own cut. This was done
in the editor that's coming next.

<sub>Film: <a href="https://durian.blender.org">Sintel</a>, © Blender Foundation, <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. Both pictures on this page show it, cut and captioned.</sub>

## What to ask for

Talk to your agent the way you'd brief an editor:

> Cut a 60-second vertical short with captions from ~/Movies/talk.mp4.

> Edit ~/Movies/tutorial.mov into a tighter YouTube video. Cut the long pauses
> and false starts, and write chapters.

> Make a 12 second opening title. Put the name on screen in big moving type
> that hits with the cuts.

> Transcribe ~/Desktop/interview.m4a.

You get a new video file. mockingbird never changes your footage and never
saves a video over a file you have. If you don't like something, say so, and
your agent changes it.

## Install

You need about 3 GB of free space and an AI agent, on one of these:

- a Mac with an Apple chip (M1 or newer) and [Homebrew](https://brew.sh). Intel Macs [don't work yet](https://github.com/NirjharBhattacharjee/mockingbird/issues/1476)
- Linux, with git, curl, unzip and [ffmpeg](https://ffmpeg.org/download.html) 8.0 or newer
- Windows on an x64 processor

**On a Mac or Linux**, in a terminal:

```sh
curl -fsSL https://github.com/NirjharBhattacharjee/mockingbird/releases/latest/download/install.sh | bash
```

**On Windows**, in PowerShell:

```powershell
irm https://github.com/NirjharBhattacharjee/mockingbird/releases/latest/download/install.ps1 | iex
```

It downloads a speech model (1.1 GB on Apple silicon, 0.2 GB elsewhere) and a
Chrome without a window that draws captions and graphics (about 150 MB). You
can run it again safely.

<details>
<summary>With Homebrew instead, on a Mac</summary>

```sh
brew install nirjharbhattacharjee/mockingbird/mockingbird
mockingbird models pull
mockingbird models pull chrome
```

</details>

<details>
<summary>Let your agent install it</summary>

Paste this into an agent that can run commands. It installs mockingbird, checks
it and connects itself:

```text
Set up mockingbird on this computer by following
https://raw.githubusercontent.com/NirjharBhattacharjee/mockingbird/main/docs/AGENT_INSTALL.md
```

</details>

- **Linux on ARM:** mockingbird doesn't download a Chrome for it yet. Set
  `MOCKINGBIRD_CHROME` to one you have, or captions are plain subtitles and
  graphics and music can't be made.
- **Your computer blocks it?** The programs aren't signed by Apple or Microsoft
  yet. [How to let it run](docs/README.md#apple-could-not-verify-mockingbird).
- **Update:** run the install command again, or `brew upgrade mockingbird`. It
  never checks for updates by itself.
- **Remove:** [Uninstalling](docs/README.md#uninstalling).

## Connect your agent

```sh
mockingbird setup
```

It finds Claude Code, Codex, Cursor, Gemini CLI and, on a Mac, VS Code, and
asks before it adds itself. Any other agent that speaks MCP works too:
[add it by hand](docs/MCP.md#register-it). Restart your agent, then ask it for
a video. `mockingbird doctor` checks every part.

**Claude Code** can take the [plugin](plugin/README.md) in place of `setup`. It
brings the same tools, and a guide for each kind of video:

```text
/plugin marketplace add NirjharBhattacharjee/mockingbird#main
/plugin install mockingbird@mockingbird
```

**Gemini CLI** needs a paid API key, unless you already have Gemini Code Assist
Standard or Enterprise. Google [stopped serving it to personal accounts](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals)
on 18 June 2026.

**Claude Desktop** gets [a file you double-click](docs/MCP.md#claude-desktop)
with the next release. Nobody has tried it in Claude Desktop itself yet.

mockingbird has no AI model of its own. What your agent costs is between you
and its maker.

## Every tool

You don't call these yourself. They're here so you know what to ask for. The
ones marked *next* aren't in version 1.0.0.

| Tool | What it does |
|---|---|
| **Watch and listen** | |
| [`transcribe`](https://mockingbirdvoice.org/docs/tools/transcribe) | Turns speech into text, with a time for every word |
| [`frames`](https://mockingbirdvoice.org/docs/tools/frames) | Takes stills from a video, to see what's on screen |
| [`scenes`](https://mockingbirdvoice.org/docs/tools/scenes) | Finds the cuts in a video |
| [`measure`](https://mockingbirdvoice.org/docs/tools/measure) | Reads a finished video's size, length and loudness |
| **Cut** | |
| [`edit`](https://mockingbirdvoice.org/docs/tools/edit) | Builds the cut and changes it one step at a time |
| [`pauses`](https://mockingbirdvoice.org/docs/tools/pauses) | Finds the pauses, and the clips that leave them out |
| [`sync`](https://mockingbirdvoice.org/docs/tools/sync) | Lines up several recordings of one take by their sound |
| [`track`](https://mockingbirdvoice.org/docs/tools/track) | Follows a face, a logo or anything else through a shot |
| [`effects`](https://mockingbirdvoice.org/docs/tools/effects) | Lists the picture and sound effects a clip can have |
| [`render`](https://mockingbirdvoice.org/docs/tools/render) | Makes a quick draft, or the finished video |
| [`export`](https://mockingbirdvoice.org/docs/tools/export) | Saves the edit for Final Cut, Resolve or Premiere |
| **Words** | |
| [`captions`](https://mockingbirdvoice.org/docs/tools/captions) | Makes captions that light up each word as it's said |
| [`dictionary_add`](https://mockingbirdvoice.org/docs/tools/dictionary_add) | Teaches mockingbird how to spell a name |
| [`dictionary_list`](https://mockingbirdvoice.org/docs/tools/dictionary_list) | Lists the names it already knows |
| **Colour** | |
| [`color_read`](https://mockingbirdvoice.org/docs/tools/color_read) *next* | Looks at every shot and measures its light |
| [`color_grade`](https://mockingbirdvoice.org/docs/tools/color_grade) *next* | Grades every clip in a project in one go |
| [`color_match`](https://mockingbirdvoice.org/docs/tools/color_match) *next* | Gives a clip the colours of a picture you like |
| [`color_lut`](https://mockingbirdvoice.org/docs/tools/color_lut) *next* | Brings in, lists and saves colour files |
| [`color_notes`](https://mockingbirdvoice.org/docs/tools/color_notes) *next* | Remembers what you've said about colour |
| [`scopes`](https://mockingbirdvoice.org/docs/tools/scopes) | Measures brightness, colour and skin in the picture |
| **Sound** | |
| [`audio_stats`](https://mockingbirdvoice.org/docs/tools/audio_stats) | Measures loudness, background noise, and music under speech |
| [`music`](https://mockingbirdvoice.org/docs/tools/music) | Makes background music from code, with nothing to license |
| **Motion and looks** | |
| [`motion`](https://mockingbirdvoice.org/docs/tools/motion) | Draws titles and moving graphics, written as code |
| [`look`](https://mockingbirdvoice.org/docs/tools/look) | Shows you a look to say yes to before the edit |
| **Screen recordings** | |
| [`screen_frames`](https://mockingbirdvoice.org/docs/tools/screen_frames) | Saves exact full-size frames of a recording |
| [`screen_changes`](https://mockingbirdvoice.org/docs/tools/screen_changes) | Finds when the screen changed, and by how much |
| [`screen_watch`](https://mockingbirdvoice.org/docs/tools/screen_watch) | Puts timed stills on one sheet, and measures loudness |
| [`screen_privacy`](https://mockingbirdvoice.org/docs/tools/screen_privacy) | Looks for email addresses, file paths and names on screen |
| [`screen_normalize`](https://mockingbirdvoice.org/docs/tools/screen_normalize) | Gives an uneven recording a steady frame rate |
| [`screen_render`](https://mockingbirdvoice.org/docs/tools/screen_render) | Zooms, blurs and points at things in a screen recording |
| **Set up** | |
| [`guide`](https://mockingbirdvoice.org/docs/tools/guide) | Gives your agent tips for one kind of video |
| [`status`](https://mockingbirdvoice.org/docs/tools/status) | Says whether mockingbird is ready, and what's missing |

For people building on them, [MCP.md](docs/MCP.md) has the details.

## What stays on your computer

mockingbird never uploads your footage, its sound or its words. There's no
account, no paid version and no limit ([why](docs/PHILOSOPHY.md)).

- **Your agent is the exception.** It's given the words, stills and file names
  it asks for. If its model runs in the cloud, those go to the company that
  runs it. With a model on your own computer, they stay there.
- **What it downloads** is what you ask for: the installer, `mockingbird setup`
  and `mockingbird models pull`.
- **Two parts made by others report on your computer, up to version 1.0.0.** On
  a Mac or Linux, one gives Microsoft an id for it, its model and system, and how
  the speech detector ran ([#1027](https://github.com/NirjharBhattacharjee/mockingbird/issues/1027)).
  The other sends its makers a report if mockingbird crashes
  ([#1028](https://github.com/NirjharBhattacharjee/mockingbird/issues/1028)). The
  next release turns both off, except crash reports on Windows. We found no
  footage or words in either. To turn them off now, set
  `ORT_DISABLE_TELEMETRY=1` and `DO_NOT_TRACK=1` where your agent starts. Codex
  doesn't pass those on, so put them in its `~/.codex/config.toml`, under
  `[mcp_servers.mockingbird.env]`.

[Security and privacy](docs/SECURITY_PRIVACY.md) has the whole list.

## Help, and helping

- **Something isn't working:** run `mockingbird doctor`, then see
  [troubleshooting](docs/README.md#troubleshooting) or
  [tell us](https://github.com/NirjharBhattacharjee/mockingbird/issues/new/choose).
- **Want to help:** try it on a real video and say what went wrong. To change
  the code, start with [CONTRIBUTING.md](CONTRIBUTING.md) and
  [how it's built](docs/ARCHITECTURE.md).
- **Came for dictation?** mockingbird was a dictation app up to v0.3.2.
  [What happened to it](docs/README.md#coming-from-dictation).

## Licence

[MIT](LICENSE). Use it, change it, share it.
