# mockingbird docs

The [user guide](#user-guide) comes first: updating, removing, every command,
settings and troubleshooting. After it, the [design docs](#design-docs).

To install mockingbird and connect your agent, start with the
[README](../README.md). For how to make things with it, see
[mockingbirdvoice.org/docs](https://mockingbirdvoice.org/docs).

# User guide

This page describes the newest code. Version 1.0.0 doesn't have the
`workspace`, `projects` and `color-notes` commands, and its `uninstall`
[works differently](#uninstalling).

## Installing

### What the installer does

[Read the script](../scripts/install.sh) first if you like. It skips anything
you already have, so it's safe to run again.

- **On a Mac,** it installs Bun, whisper-cpp and ffmpeg with Homebrew. If
  Homebrew is missing, it offers to install that too, which needs an
  administrator account.
- **On Linux,** git, curl, unzip and ffmpeg come from your package manager. It
  tells you the command if one is missing. Bun and whisper-server are pinned
  downloads.
- **On Windows,** winget gets Git and ffmpeg.

Then it clones mockingbird into `~/mockingbird` at the latest release. It
downloads the speech models (about 1.1 GB on an Apple Silicon Mac, 0.2 GB
elsewhere) and the headless Chrome that draws captions and motion graphics,
and checks each against its sha256.

`mockingbird setup` also offers tesseract, which only `screen_privacy` needs.

### Linux on ARM

Chrome has no build for it. Set `MOCKINGBIRD_CHROME` to a Chrome you have, or
captions are plain subtitles and motion and music can't run. An agent started
from the desktop doesn't see a variable set only in a terminal, so put it in
the `env` of the agent's mockingbird server entry, or in `~/.profile` and log
in again.

### Updating

mockingbird never checks for updates itself: that would be a network call it
doesn't make. To update, run the install command again. It moves
`~/mockingbird` to the latest release and refuses if you've edited files
there. With Homebrew, `brew upgrade mockingbird`.

To test what's coming before it's released, install the beta:

```sh
curl -fsSL https://github.com/NirjharBhattacharjee/mockingbird/releases/latest/download/install.sh | MOCKINGBIRD_CHANNEL=beta bash
```

Or the `staging` branch, where finished work waits to be tried before it
reaches `main` (rebuilt on every push to it):

```sh
curl -fsSL https://github.com/NirjharBhattacharjee/mockingbird/releases/latest/download/install.sh | MOCKINGBIRD_CHANNEL=staging bash
```

### Coming from dictation

Up to v0.3.2, mockingbird was a voice dictation app.
[#134](https://github.com/NirjharBhattacharjee/mockingbird/issues/134) explains
why that ended. Updating from v0.3.2 or earlier removes it: the installer takes
out its background agent and gives the Fn key back to macOS (after you log out).
On a Homebrew install the same happens by itself, the next time the old agent
starts. Your dictionary words are kept.

### Uninstalling

```sh
mockingbird uninstall
```

> [!WARNING]
> Version 1.0.0 deletes the whole `~/.mockingbird` folder, with any speech
> models you added. It offers to keep a copy of your dictionary and of old
> dictation recordings. Copy out anything else you want first. The rest of this
> section is about the newest code.

It lists what it will remove, with sizes, and asks first. From
`~/.mockingbird` it removes only what mockingbird can download or make again:
the models it picked itself, Chrome and Bun, the cache, the fonts it fetched,
the logs, and `data.db` once your dictionary is copied to
`~/mockingbird-dictionary.txt` and your colour notes to
`~/mockingbird-color-notes.txt`. Your own work is listed and stays where it is:
conversations, threads and their renders, uploads, your own fonts and LUTs,
recordings, and every speech model you added, one from `models pull <name>`
too. A model counts as mockingbird's by what's in the file, not by its name.
Answer no when it asks about keeping them and they're deleted for
good. Links, projects, files it doesn't know and folders it can't read always
stay, and so does the whole folder when `MOCKINGBIRD_HOME` is one of your own.

It also removes the command, the PATH line the installer added, and
`~/mockingbird` if that's the installer's clone with no changes of yours. If
a file can't be deleted, the command and the code stay, so you can run it
again. Quit the desktop app and stop `mockingbird workspace` first, or it
removes nothing. `--yes` answers for you, and keeps your work and a copy of
the words.

Your project folders always stay, and it lists them. It leaves ffmpeg and the
other tools, and doesn't edit your agents' settings: it prints how to take
mockingbird out of them. A Homebrew install says to run
`brew uninstall mockingbird`. On Windows a running program can't be deleted,
so it names what to delete by hand.

By hand: look through `~/.mockingbird` for anything you want to keep
(`uploads/`, `threads/`, `workspace.db`, `fonts/user/` and `luts/` are yours),
then delete it, `~/mockingbird` and `~/.local/bin/mockingbird`, and the two
lines the installer added to your shell profile, under `# Added by the
mockingbird installer`.

### Manual install

```sh
brew install bun whisper-cpp ffmpeg go
git clone https://github.com/NirjharBhattacharjee/mockingbird.git
cd mockingbird
bun install
bun apps/daemon/src/cli.ts models pull
bun apps/daemon/src/cli.ts models pull chrome
(cd apps/cli && go build -o mockingbird .)
mkdir -p ~/.local/bin
ln -sf "$PWD/apps/cli/mockingbird" ~/.local/bin/mockingbird
# If ~/.local/bin isn't on your PATH yet:
export PATH="$HOME/.local/bin:$PATH"
```

## Commands

| Command | Does |
|---|---|
| `mockingbird mcp` | Serves the editing tools to an agent over MCP. The agent starts it; you don't run it yourself. |
| `mockingbird record <file>` | Records the microphone until Enter or Ctrl-C (or `--for <seconds>`), for a voiceover your agent builds a video around. `.wav` is 48 kHz mono, `.m4a` AAC. It says how long the take is and its loudest peak in dBFS, and exits 1 if that's under −80, a take so quiet it's almost certainly no sound at all (often the mic permission), though it can be a real, very quiet recording. `--devices` lists the inputs, `--device` picks one. |
| `mockingbird transcribe <file>` | Prints a file's speech as `[mm:ss]` lines. `--words` gives each word's start and end, `--from`/`--to` (seconds) one stretch, `--model`/`--language` the model and language for this file. |
| `mockingbird dictionary` | Lists the words it spells a particular way. `add "Nirjhar Bhattacharjee"`, `add "cat puck => Catppuccin"` (what it hears => what to write), `remove <term>`. |
| `mockingbird color-notes` | Lists what you've told agents about colour, and grades you liked. `add "My phone goes blue indoors"`, `remove <number>`. |
| `mockingbird setup` | Installs what's missing (ffmpeg, whisper-cpp, the models, Chrome, tesseract for `screen_privacy`, and on a Mac Apple's command line tools for the editor's versions), then adds mockingbird to your coding agents. Asks before each step; `--yes` doesn't. |
| `mockingbird doctor` | Checks every part, names what's broken and how to fix it, and lists which agents have mockingbird. `--json` for agents. |
| `mockingbird models` | Lists the Whisper models you have. `models use <file>` picks one, `--language <code>` for one language only, `--default` goes back. |
| `mockingbird models pull` | Downloads the speech models. `models pull <name or URL>` downloads any Whisper model, checked against its sha256 (a name like `large-v3-turbo`, a Hugging Face link, or any https link with `--sha256`). `models pull chrome` gets the Chrome that draws captions, graphics and music, and `models pull modnet` the model that finds a person in the picture (26 MB). With `setup`, the only commands that use the network. |
| `mockingbird status` | Whether the models, ffmpeg and whisper-server are installed. |
| `mockingbird projects` | Lists your projects. `new "<name>"` makes a project folder (in `~/Movies/mockingbird`, or `--in <folder>`) with `footage/`, `assets/`, `videos/` and `renders/`. `add <folder>` adds a folder that already holds an edit, as it is. `import <project> <files>` copies footage, sound, pictures or fonts in (`--link` leaves them where they are). `show <project>` lists its videos and files. |
| `mockingbird workspace` | Opens the editor: serves it on this computer and prints its link. `--port <n>` picks the port. Ctrl+C stops it. |
| `mockingbird uninstall` | Removes mockingbird, after asking. Your own work stays unless you say otherwise. |

Settings, as environment variables:

| Variable | Default | Does |
|---|---|---|
| `MOCKINGBIRD_HOME` | `~/.mockingbird` | where models and `data.db` live |
| `MOCKINGBIRD_PROJECTS` | `~/Movies/mockingbird` (`~/Videos` off a Mac) | where a new project's folder is made |
| `MOCKINGBIRD_ASR_MODEL` | the one `models use` picked | a Whisper file in `models/`, or a path |
| `MOCKINGBIRD_CHROME` | the one `models pull chrome` got | the Chrome that draws captions, graphics and music |
| `MOCKINGBIRD_LANGUAGE` | `en` | what's spoken: a code like `de` or `hi`, or `auto` |

## Troubleshooting

Run `mockingbird doctor` first. It checks every part and says how to fix what's
broken.

| Problem | Fix |
|---|---|
| The agent can't find `mockingbird` | Give its MCP config the full path: `command -v mockingbird` prints it. |
| `Whisper model not found` | `mockingbird models pull`. |
| `whisper-server not ready` | `mockingbird doctor` names the fix for your system. |
| A long file stops partway | The agent cut the call off. In Codex or Gemini CLI, run `mockingbird setup`, which gives it a day, or raise the limit yourself: `tool_timeout_sec` under `[mcp_servers.mockingbird]` in Codex, `timeout` (ms) in mockingbird's entry in Gemini CLI's `settings.json`. In Claude Code, raise `MCP_TOOL_TIMEOUT` (ms). Cursor's CLI stops a call after a minute and has no setting for it, so use Cursor's editor for long videos. |
| A name comes out wrong | `mockingbird dictionary add "<the right spelling>"`, or `"<what it writes> => <the right spelling>"`. |
| `command not found: bun` | Open a new terminal window. |

The first transcription on a Mac pauses about 15 seconds while macOS prepares
the GPU.

### "Apple could not verify mockingbird"

The `mockingbird` binary isn't signed with an Apple Developer ID or
notarized yet: that needs a paid yearly certificate the project doesn't
have yet.

The install command and Homebrew never show this warning: a file that
`curl` or Homebrew downloads isn't marked as coming from the internet, so
macOS runs it. The warning only appears when you download
`mockingbird-darwin-arm64` from the releases page in a browser. Running it
then gets the process killed, and macOS says it "could not verify" the app.
To run it anyway, check it against the release's `checksums.txt`, then
remove the browser's mark:

```sh
shasum -a 256 mockingbird-darwin-arm64   # compare with checksums.txt
xattr -d com.apple.quarantine mockingbird-darwin-arm64
```

Or open **System Settings → Privacy & Security** and click **Open Anyway**
next to the message about mockingbird.

The Windows binary isn't signed either. The PowerShell install command never
shows a warning, because a file PowerShell downloads isn't marked as coming
from the internet. If you download `mockingbird-windows-x64.exe` in a browser,
SmartScreen says "Windows protected your PC". Check it against
`checksums.txt`, then click **More info** and **Run anyway**, or remove the
mark in PowerShell:

```powershell
Get-FileHash mockingbird-windows-x64.exe   # compare with checksums.txt
Unblock-File mockingbird-windows-x64.exe
```

## Privacy

- Your footage is read where it is and never uploaded by mockingbird. After
  installing, the only downloads are `mockingbird models pull` and
  `mockingbird setup`, which asks first, except with `--yes`.
- Up to version 1.0.0, two parts made by others report on your computer: see
  [the network policy](./SECURITY_PRIVACY.md#3-network-policy).
- **The agent decides where results go.** A transcript returned to a cloud
  model goes to that model's provider. See [MCP.md](./MCP.md#where-your-text-goes).
- Stills from `frames` go to a temp folder; renders go beside the source and
  never overwrite a file.

More: [SECURITY_PRIVACY.md](./SECURITY_PRIVACY.md)

## Development

| Command | Does |
|---|---|
| `bun run test` | Unit tests |
| `bun run test:integration` | All tests, with the real models, whisper-server and ffmpeg |
| `bun run typecheck` | Type-check |
| `bun run lint` / `bun run format` | Check / fix style |
| `bun run bench:models` | Compare Whisper models |
| `bun run bench:colour` | Score the reference match ([COLOUR_MATCH.md](./COLOUR_MATCH.md#5-results)) |
| `bun run bench:grade` | Score the film grade, and bad grades, against a real film's colourist ([COLOUR_FILM.md](./COLOUR_FILM.md)) |
| `bun apps/daemon/src/cli.ts <cmd>` | The `mockingbird` command, from a clone |

Code lives in `apps/daemon` (the engine: commands and the MCP server),
`apps/web` (the editor's page), `apps/desktop` (its window), `apps/cli` (the
`mockingbird` command) and `packages/` (audio, speech detection, speech-to-text,
captions, motion graphics, storage); see [AGENTS.md](../AGENTS.md).

# Design docs

- **[PHILOSOPHY.md](./PHILOSOPHY.md)** — why this exists and what it must
  never become: free, every feature, open to everyone, local-first.
- **[MCP.md](./MCP.md)** — what each tool is for, `render`'s options, and where
  results go.
- **[MCP_PROJECTS.md](./MCP_PROJECTS.md)** — project files and `edit`.
- **[MCP_MOTION.md](./MCP_MOTION.md)** — `motion`, `look` and `music`.
- **[RENDER.md](./RENDER.md)** — how `render`, `motion` and `music` build a video:
  filter graph, ffmpeg, stream copy, the segment cache, the motion sandbox.
- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — stack, how an edit flows,
  layout, packaging and CI.
- **[SECURITY_PRIVACY.md](./SECURITY_PRIVACY.md)** — threat model, data
  inventory, network policy, and the open risks.
- **[MODELS.md](./MODELS.md)** — Silero VAD and Whisper: why these, measured.
- **[DATABASE.md](./DATABASE.md)** — `data.db`: the dictionary, settings and colour notes.
- **[WORKSPACE.md](./WORKSPACE.md)** — the design of the editor's window
  (projects, threads, versions), its rules and its traps.

At the repo root: **[../CONTRIBUTING.md](../CONTRIBUTING.md)**, required
reading before an issue or PR, and **[../SECURITY.md](../SECURITY.md)**, where
to report a vulnerability privately.
