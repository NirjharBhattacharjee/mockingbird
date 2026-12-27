# mockingbird — security & privacy

> **Owner:** bhattacharjeenirjhar26@gmail.com
> **Last updated:** 2026-12-15 (serving a render the last walk found, #582)
>
> Where something is a guarantee enforced in code, this says so. Where it's
> an open risk, it says that instead. This file is not marketing copy.

mockingbird is built around one sentence: **your footage never leaves your
computer because of mockingbird.** Raw video is about as private as data
gets: faces, voices, homes, screens, other people. This document makes that
claim checkable, and is honest about what local-first doesn't cover, chiefly
that the AI agent driving mockingbird decides where tool results go.

The dictation-era version (microphone, Accessibility and Input Monitoring
grants, dictation history) is in git: `git show v0.3.2:docs/SECURITY_PRIVACY.md`.

## Table of contents

1. [Threat model](#1-threat-model)
2. [Data inventory — what mockingbird actually touches](#2-data-inventory--what-mockingbird-actually-touches)
3. [Network policy](#3-network-policy)
4. [macOS permissions](#4-macos-permissions)
5. [At-rest storage & retention](#5-at-rest-storage--retention)
6. [Process & trust boundaries](#6-process--trust-boundaries)
7. [Supply chain & install integrity](#7-supply-chain--install-integrity)
8. [Known privacy issues — open, unresolved](#8-known-privacy-issues--open-unresolved)
9. [Hardening roadmap](#9-hardening-roadmap)
10. [Reporting a vulnerability](#10-reporting-a-vulnerability)

---

## 1. Threat model

**Defended against:**

- A remote party (us, a cloud API, an analytics SDK) seeing your footage,
  transcripts or renders, or learning that you use mockingbird, because of
  anything mockingbird does.
- A page an agent writes for `motion`, or a generator for `music`, reaching the network
  ([§6](#6-process--trust-boundaries)).
- A web page open in your browser, another user of this computer, or another
  device on your network reaching the workspace's server without its token
  ([§6](#the-workspace)).

**Not defended against:**

- **The agent you connect.** Whatever a tool returns (a transcript, still
  paths the agent then opens, file names) goes wherever that agent sends it.
  With a cloud-hosted model, that's its provider. That's your choice of
  tool, and [MCP.md](./MCP.md#where-your-text-goes) says so where the
  server is set up.
- **A device you gave the workspace's link to.** Remote access is the whole
  workspace: that device can read the project, see its stills and renders,
  and tell an agent what to do, and an agent can run commands as you.
- **A local attacker running code as you**, or malware on the machine. It
  can read your videos and `~/.mockingbird` directly, and reach a
  whisper-server on `127.0.0.1` while a transcription runs.
- **A compromised mockingbird release.** It runs with your user's file
  access. [§7](#7-supply-chain--install-integrity) is the control.

## 2. Data inventory — what mockingbird actually touches

| Data | Sensitivity | Where | Persisted? |
|---|---|---|---|
| Your source videos and audio | High | wherever you keep them; read, never moved or changed | yours |
| Decoded audio | High | memory, and HTTP over loopback to whisper-server | no |
| Transcripts and word times | High | returned to the agent | no, unless the agent saves them |
| Draft proxies: small copies of the stretches of large sources a project uses | High | `~/.mockingbird/cache/proxies/` | yes, held to 1 GB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted |
| Whole copies of your MPEG-TS footage (`.ts`, `.mts`, `.m2ts`), made to cut it at the right frames (#900), and to hear one whose clock starts again (#1170) | High | `~/.mockingbird/cache/streams/` | yes, held to 4 GB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted; deleting a source doesn't remove its copy |
| A PNG of each HEIC, AVIF and one-frame GIF photo you use (#898) | High | `~/.mockingbird/cache/photos/` | yes, held to 1 GB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted; deleting a photo doesn't remove its PNG |
| A project's words and pauses (the word cache) | High | `~/.mockingbird/cache/words/`, one file per source, model and language | yes, until `~/.mockingbird` is deleted or the cache folder is |
| Rendered segments of a project: its footage and sound, cut and encoded | High | `~/.mockingbird/cache/segments/` | yes, held to 2 GB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted; deleting a source or a render doesn't remove them |
| A draft's rendered segments: the same, at half the size | High | `~/.mockingbird/cache/segments-draft/` | yes, held to 1 GB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted; deleting a source or a render doesn't remove them |
| Drawn caption and text lines: each line's words as a picture | High | `~/.mockingbird/cache/captions/` | yes, held to 256 MB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted |
| Whether a video's frames are on its stated rate, or the rate they run at (#622, #899): a few bytes, named by a hash of its path, size and time | Low | `~/.mockingbird/cache/grids/` | yes, held to about 1,000 of them (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted |
| A project's overlays, rendered (what its pages draw) | Medium | `~/.mockingbird/cache/overlays/` | yes, held to 2 GB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted |
| A project's generated music beds | Low | `~/.mockingbird/cache/music/` | yes, held to 512 MB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted |
| Subject masks: the shape of the person in a clip, as grey video | Medium | `~/.mockingbird/cache/masks/` | yes, held to 512 MB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted |
| Baked grades: a settled grade's colour as a `.cube` LUT, no picture (one a control is moving through isn't kept) | Low | `~/.mockingbird/cache/grades/` | yes, held to 256 MB (least recently used goes first, never one used in the last hour), or until `~/.mockingbird` or the cache folder is deleted |
| Stills (`frames`) | High | a new temp folder per call | yes, until the OS clears temp |
| A versioned project's history: every saved state of its project files, pages, styles, the small files beside a project file (a look, a graphic's source) and the pictures and other files its pages show, up to 5 MB each, never footage or a hidden file | Medium | `.git` in the project folder | yes, until the folder or its `.git` is deleted |
| A project's threads: a copy of those files per thread, with links to the project's footage | Medium | `~/.mockingbird/threads/` | yes, until `~/.mockingbird` is deleted |
| Renders | High | beside the source, or where `out` says | yes, they're the point |
| Dictionary (names, jargon) | Medium | `data.db`, `dictionary` | yes, until removed |
| Settings (the model in use) | Low | `data.db`, `settings` | yes |
| The projects mockingbird knows: each one's name and folder | Low | `workspace.db`, `project` | yes, until removed |
| What your agents used: token counts and cost per day, thread, agent and model | Low | `workspace.db`, `usage` | yes, until `workspace.db` is deleted |
| Workspace conversations: what you wrote, what the agent answered and the tools it ran | High | `workspace.db`, `item` | yes, until the thread is deleted, or `workspace.db` is |
| Files attached or added to the library from a browser | High | `~/.mockingbird/uploads/` | one a message or a project names stays until you delete it; one nothing names goes at a start once over a day old |
| The workspace's stills (timeline, before and after) | High | `~/.mockingbird/cache/stills/` | yes, held to 100 MB, the oldest made going first |
| The frames its graded stills are made from | High | `~/.mockingbird/cache/frames/` | yes, held to 40 MB, the oldest made going first |
| Imported footage and assets: a copy (a clone on APFS) or a link, read-only | High | the project folder, `footage/` and `assets/` | yes, they're yours |
| Model weights | None (public files) | `~/.mockingbird/models/` | yes |
| Headless Chrome | None (public files) | `~/.mockingbird/bin/` | yes |
| Install logs | Low | `~/.mockingbird/logs/` | yes |

An upgraded Mac may still have dictation's `~/.mockingbird/recordings/` and
`calibration/` folders. Nothing reads them now; `mockingbird uninstall` lists
them and leaves them in place, unless you say to delete your own work.

## 3. Network policy

Enforced by [ARCHITECTURE.md §9](./ARCHITECTURE.md#9-everything-is-local):

- **No cloud model in mockingbird.** whisper-server runs on `127.0.0.1`, on
  a free port, only for the length of a call.
- **No telemetry, analytics or crash reporting.** Any future opt-in stats
  are off by default and asked for on their own. Two things the engine runs
  on have their own, and `packages/privacy` turns them off before either
  starts. onnxruntime 1.29 and later sends Microsoft an id for the computer,
  its model and system, and each model's file name, run count and timings,
  on macOS and Linux (#1027; every release up to v1.0.0 did this). Bun sends
  its makers a report when it crashes (#1028). On macOS and Linux a crash is
  still reported if it happens during the installer's `bun install`, or before
  the engine's first import has run. On Windows two gaps are left: Bun's
  report still goes, and onnxruntime writes events to Windows' own tracing,
  which the diagnostic data setting there governs.
- **No account, login or license server.**
- **The only download is one you run:** `mockingbird models pull`, which
  prints each URL and checks each file against a pinned sha256: the speech
  models, and on Linux and Windows whisper.cpp's whisper-server build.
  `models pull chrome` fetches the headless Chrome that `motion`, `music`
  and captions render in, with the open-licensed fonts pages and captions
  use, from google/fonts on GitHub ([NOTICE.md](../NOTICE.md)), checked
  the same way. `models pull modnet` fetches MODNet, the 26 MB model
  subject masks run, from a pinned Hugging Face commit, checked the same
  way. `mockingbird setup` runs
  the same downloads (all but MODNet, which only `models pull modnet`
  fetches; just the fonts where there's no pinned Chrome), after showing
  their size and hosts, and `brew install` for a missing ffmpeg,
  whisper-cpp or tesseract after naming them; each only on a yes (or `--yes`). Homebrew
  fetches and checks its own downloads. No update checks.
- **`mockingbird mcp` opens no port.** The agent starts it and talks over
  stdin and stdout.
- **The workspace's server is the one long-running listener.** It binds `127.0.0.1`,
  wants a token on every request and makes no call out. It binds another
  address only while the user has remote access on
  ([§6](#the-workspace)). The desktop app loads that server's page and
  nothing else, and never checks for updates.
- **The stack rule is a security control.** Every dependency is code in
  this repo or a program we spawn with arguments we control
  ([ARCHITECTURE.md §3](./ARCHITECTURE.md#3-technology-stack)).

## 4. macOS permissions

None. Reading and writing files the user points at needs no TCC grant. A
folder macOS protects (Desktop, Documents, Downloads) prompts for the
terminal or agent app that runs mockingbird, the first time, as it would for
`ls`. `mockingbird record` needs the microphone: macOS asks once, for the
terminal it runs in, and the answer is that terminal's to keep or revoke in
System Settings → Privacy & Security → Microphone. It records only while the
command runs and only into the file it was given; a recording that comes out
silent says where to look, since a denied mic records silence rather than
failing.

## 5. At-rest storage & retention

- `data.db` is unencrypted SQLite holding the dictionary and settings
  ([DATABASE.md](./DATABASE.md)). Nothing in it expires.
- Stills go to `mkdtemp` folders under the system temp directory. The
  workspace's go in `~/.mockingbird/cache/stills/`, held to 100 MB, and `cache/frames/`,
  to 40 MB, the oldest made going first.
- Renders never overwrite an existing file.
- `mockingbird uninstall` removes the code, the command and what it can fetch or make
  again in `~/.mockingbird`, once the dictionary is copied out. Conversations, threads,
  uploads, own fonts, LUTs and speech models are listed and stay, unless you say to
  delete them. A model goes only when its contents match one the engine picks itself. A
  `MOCKINGBIRD_HOME` of your own is left whole, and it says where that is and how big.

## 6. Process & trust boundaries

```mermaid
flowchart LR
    AG["the agent"] <-->|stdin/stdout| MCP["mockingbird mcp\n(your user's file access)"]
    MCP -->|spawn| FF["ffmpeg"]
    MCP <-->|HTTP, 127.0.0.1, free port| WS["whisper-server"]
    MCP -->|spawn under sandbox-exec,\nnetwork denied| MS["motion runner"]
    MS -->|spawn, pipe| CH["headless Chrome\n(HTML pages, music)"]
```

- **`motion` runs a page the agent wrote** ([MCP_MOTION.md](./MCP_MOTION.md#motion-graphics)).
  Each call starts a new Bun process under `sandbox-exec` with every network
  operation denied, so the page, and the Chrome it runs in, can't reach the
  network. It can still read and write files as you, which is no more than
  an agent with a shell has, but an agent with only file-writing tools gains
  a way to run code. The server never fetches a page; it runs a path the
  agent gives it. An agent that shouldn't run code on your computer
  shouldn't be given `mockingbird mcp`.
- **A `music` generator is the agent's code too**, run the same way: in
  Chrome, started from a new process under the same sandbox.
- **An HTML page renders in Chrome inside that sandbox.** Chrome is
  started from the sandboxed process, so the network is denied to it and
  to the page as well; a `fetch` from a page fails there.
- **How each OS keeps a page off the network (#157).** On every OS, Chrome
  starts with `--host-resolver-rules=MAP * ~NOTFOUND` (no name resolves)
  and a proxy on `127.0.0.1:9` with loopback not bypassed (an IP address
  goes nowhere), and `launchChrome` turns on DevTools' `Fetch` interception
  for the whole browser, so every request from every tab it opens (a motion
  page, a caption, a music generator) stops there and is failed unless it's
  a file on this computer. That also fails a `file://` URL with a host,
  which Windows would read over SMB. The flags and the gate each stop a
  `fetch` alone; the tests fetch a server on `127.0.0.1` and check it was
  never reached. WebRTC may send UDP only through the proxy
  (`--force-webrtc-ip-handling-policy=disable_non_proxied_udp`; the test's
  STUN server got 4 packets without it, 0 with it). Around Chrome and the runner:
  - **macOS:** `sandbox-exec` with `deny network*`.
  - **Linux:** a user and network namespace (`unshare -rn`), which has no
    interface but loopback. Some kernels refuse one to a normal user
    (Ubuntu's AppArmor setting `apparmor_restrict_unprivileged_userns`);
    then Chrome's blocking stands alone.
  - **Windows:** Chrome's blocking alone; Windows has no sandbox a process
    can put itself in without a service or admin rights.
  - A canvas script is imported by the runner itself, outside Chrome, so it
    runs only where there is an OS sandbox (macOS, Linux with a namespace);
    elsewhere `motion` refuses it and asks for a page. Chrome's own
  sandbox can't start inside another, so it runs with `--no-sandbox`. A
  motion page or music generator can read files through `file://` only in
  its own folder, the fonts' folders and the plugin's (the kit, styles and
  generators), and for a page inside a versioned project, that project's
  `footage/` and `assets/` (#370): the same `Fetch` gate fails any other file, after following
  symlinks, so `fetch("../../x")` gets an error that names the file and the
  folders the page may read (#312). A look board may also read the look's
  folder; any other page keeps what it loads under its own. The sounds a page
  lists in `mockingbird.audio` are read by ffmpeg, not Chrome, and aren't
  limited this way. Caption pages don't run the agent's code and aren't
  limited either. Chrome is
  pinned to one version and checked against its sha256 when pulled. A
  security fix in Chrome reaches users only when mockingbird bumps the pin,
  so the pin should move with Chrome's stable releases.
- **`render` draws captions in Chrome too**, started directly under the
  same no-network `sandbox-exec` profile. A caption is put on the page as
  text (`textContent`), never as markup, so an SRT can't load anything or
  run script.
- **Every tool reads any path the agent passes.** The agent can usually
  read those files itself; mockingbird adds no new reach.
- **Model files and media are untrusted input to native code.** whisper.cpp,
  onnxruntime and ffmpeg are C/C++. Models are sha256-pinned; media isn't
  and can't be, so a malicious video is as dangerous as it is to ffmpeg
  anywhere.

### The workspace

The workspace's server, page and desktop window are built
([WORKSPACE.md](./WORKSPACE.md)); remote access isn't. The server's rules
below are what the code does, each checked by
`apps/daemon/test/workspace-server.test.ts`. Remote access is still a rule
for code to land under.

```mermaid
flowchart LR
    UI["the page\n(desktop window, or a device\nyou gave the link to)"] <-->|HTTP + WebSocket, token| WS["workspace server\n(127.0.0.1)"]
    WS -->|spawn, in the thread's folder| AG["the agent CLI you picked"]
    AG <-->|stdin/stdout| MCP["mockingbird mcp"]
```

- **Every request needs the token**, on loopback too: another user of the
  computer, or a web page in a browser on it, can reach `127.0.0.1`. The
  server makes a new token (32 random bytes) each time it starts and hands
  it to the desktop window in the link. Opening the link trades the token
  for an `HttpOnly`, `SameSite=Strict` cookie and takes it out of the
  address. Tokens are compared in constant time, and a request without one
  gets a 403. The token is never kept, so a page opened before a restart
  can't get back in by itself: it says mockingbird started again, and the
  403 says to open the link `mockingbird workspace` printed.
- **A page on another site can't drive it.** The server refuses a request
  whose `Host` isn't `127.0.0.1` or `localhost` on its own port (DNS
  rebinding), refuses one whose `Origin` isn't its own page, WebSockets
  included, and takes changes only as JSON. Every answer carries a
  Content-Security-Policy that lets the page load from the server alone,
  and `Cache-Control: no-store`.
- **A file attached from a browser** is saved under
  `~/.mockingbird/uploads/`, by the last part of its name only, so a name
  can't lead out of that folder. There's no limit on its size: the token is
  the gate. A file sent to be added to the library is removed from there
  when the library takes or refuses it. One whose request to add it never
  arrived stays, as a file attached to a message does, until a start finds
  it over a day old and named by nothing mockingbird keeps: no
  conversation, no project's or thread's files, no version
  ([WORKSPACE.md §4](./WORKSPACE.md#4-where-things-live)). A copy of a
  project, or a file an agent wrote outside every project and thread, isn't
  read, so a file named only there can go. One taken off its message is
  removed then, at any age, if nothing names it.
- **The library's routes read the project's library and nothing else.** A
  file is served only if the library's own listing holds it: a file
  directly in the project's `footage/`, `assets/pictures/`, `assets/music/`
  or `assets/fonts/`, matched by the whole of the path asked for, so a
  path with `..`, an absolute one or one elsewhere in the project gets a
  404. The folder a file sits in must really be inside the project's
  `footage/` or `assets/`, so a link put where one of those folders should
  be serves nothing. A file that is itself a link is read wherever it
  leads: that's how footage left on another disk is in the library, and
  only someone who can already write the project folder can make one. A
  finished video is served only if it's one of the project's own full
  renders, found by walking the folder without following links. A render
  the last walk found is served without walking again only while it's
  still that file: no link anywhere on its path, the same size and time,
  and not a file a project file plays. Anything else walks. One made
  in a thread is listed with that thread's own addresses, and served by
  its routes under their checks. A file
  keeps its type only when that's a video, a sound, a picture or a font.
  Anything else goes out as plain bytes with `nosniff`, so nothing in a
  library can be loaded by the page as a script or opened as a page. The
  page shows a picture in an `<img>`, where an SVG's scripts don't run.
  Thumbnails are made by the same ffmpeg call as a thread's stills, with
  the same protocol and format limits.
- **Adding to the library copies a file the page names by its path.** The
  path has to be absolute and a real file, and its name has to end as
  video, sound, a picture or a font does, so `POST
  /api/projects/:id/library` can't bring in a key, a document or a
  database. It can bring in any media file or font this user can read,
  which the library's routes then serve: with the token that's no more
  than the agent can already read, and it's part of what a device given
  remote access gets. Nothing is overwritten, and imported files are
  read-only. A refusal names the file by its name alone, never its folder.
- **Removing and renaming a library file** (`.../library/remove`,
  `.../library/rename`) find it by the same checks as serving it, so
  nothing outside the library's own folders can be named. A link is
  removed or renamed itself, never the file it leads to. A new name is one
  plain file name: no separator, no first dot, no character Windows
  refuses, keeping the file's ending. Neither is done while a video's
  project file names the file.
- **Deleting a thread** (`POST /api/threads/:id/delete`) removes only
  what git lists as that project's thread of that name, never the project
  folder. A link in it is removed itself, never the library file it leads
  to. It's refused while the thread's agent works.
- **Stills and renders are read from the thread's folder, and a still
  from a file one of its project files names.** A still's
  `file` and a render's `name` are paths in the thread's folder: one that
  is absolute or has a `..` in it is refused, and a render must be one the
  thread made. `footage/` and `assets/` are links to the project's library,
  so a still may read through them, and a link that leads anywhere but the
  thread's folder or its project's is refused. A project file may name
  footage that is somewhere else on the computer, such as a file attached
  to a message and cut from where it is, and `render` reads it there. So
  that Review and the timeline can show it (#559), the server gives such a
  file's still an address with the whole path and `k`, an HMAC of the
  thread and the path under a key made new at each start. The still route
  reads outside the thread's folder only with a `k` that matches, so a
  page can see a frame of a file the server listed from a project file
  and can't ask for any other. A project file that names a file on a
  network share (`\\server\share` on Windows) gets no such address, and the
  server doesn't look at the share to see if the file is there. The
  `source` route, for the colour tab's live view, serves the whole file, not
  a frame of it. It finds the file by exactly the still's rules and refuses
  one whose ending isn't a video's. The `tags` route finds and refuses a
  file the same way and answers only its range and matrix tags, read by
  ffprobe with the still's readers and the `file` protocol. `/api/lut` reads only the grade it's
  given. ffmpeg reads a still with
  only the `file` protocol and a fixed list of video and picture formats
  allowed. The protocol alone isn't enough: on Windows a `\\server\share`
  path is a file, so a playlist could still send ffmpeg to another
  computer. The format list leaves out every playlist and list-of-files
  format, so a still reads the one file it was asked for. A still of a
  format outside the list (a rare camera format, say) shows no picture.
  Both routes need the token like every other, so another
  site's `<img>` or `<video>` gets a 403. Stills are cached in
  `~/.mockingbird/cache/stills/`.
- **A change by hand can do only what the timeline shows.**
  `POST /api/threads/:id/edit` lets six operations through, on one of the
  thread's own videos: trim, split, move, remove, a `set` that carries
  only a text's words, times and height in the picture, an overlay's times
  and box or a sound's start, and one that moves the captions up or down.
  A height or a box has to be numbers inside the picture, and a box has
  its four sides and nothing else. Any
  other operation, field or value is refused before anything is changed, as
  is a request with more than 50 operations. So the page can't add a file by
  its path, change an effect, or set the project's size or look, or anything
  of its captions but where they sit.
  It can't set the look or its approval. Asking for the full video is itself
  the user's yes to that video's titles and graphics, and is saved as theirs
  (#964); a draft needs none. Both this route and the one that asks for a draft need the token
  and are refused while the agent is working.
- **Remote access is off until the user turns it on**, and one click turns
  it off. The workspace shows which devices are connected. The link carries
  the token, so anyone who has the link has the workspace, agents included.
  The connection is plain HTTP: a private network such as Tailscale
  encrypts it, and on shared Wi-Fi anyone on that network can read the
  token and use it. A warning doesn't protect the token. Whether remote
  access may run on a network that doesn't encrypt it is the owner's
  decision, recorded here before that code lands
  ([§8](#8-known-privacy-issues--open-unresolved), issue 6).
- **The server makes no outbound connection.** It serves, and it spawns
  processes on this computer.
- **An agent is the user's own CLI**, started in the thread's folder with
  the permissions the user gave it. What it sends its provider is between
  the user and that provider, as it is today
  ([§1](#1-threat-model)). mockingbird keeps the conversation in
  `workspace.db` on this computer and sends it nowhere.
- **The agents view shows numbers the agents gave, and they stay here.**
  What an agent says it used (token counts, and a cost when it gives one)
  is kept in `workspace.db` by day, thread, agent and model. What Claude
  says about the plan's limit is kept in memory until the server stops.
  Neither leaves this computer, and mockingbird asks no service about a
  plan, a limit or a price. The one thing the view starts is each
  installed agent's own program with `--version`, once per program file
  and stopped after 5 seconds, to show its version. Nothing in mockingbird
  reads these numbers to limit anything.
- **An agent driven over the Agent Client Protocol** (Gemini CLI,
  OpenCode) is handed the thread's folder, the command that starts
  `mockingbird mcp`, and the user's messages, over its stdin. The driver
  tells it mockingbird reads and writes no files for it and has no
  terminal, and refuses every request but the one that asks the user for
  permission, so the agent can do through mockingbird only what the user
  answers yes to. Lines from the agent that aren't valid messages are
  dropped. Its own file and shell tools run as the user, as they do from a
  terminal.
- **The engine asks the user through the agent's client, never the
  model.** A `mockingbird mcp` started for a thread asks its question
  (approving a look) over stdin and stdout, as it does in any MCP client.
  The driver puts it in the conversation and only an answer given there
  counts. A turn that ends first answers it no.
- **The desktop app is a window.** It loads the server's page and nothing
  else, with `contextIsolation` and the sandbox on and `nodeIntegration`
  off. It won't navigate anywhere but the server's address, opens no other
  window, and refuses every permission a page can ask for but full screen. A link to
  another site opens in the system's browser. The page gets four things
  from it: a folder picker, a file picker, a dropped file's path, and Show
  in folder (#427), which opens a project's own `renders/` folder only
  after the engine lists that folder as a project's, and never one a link
  leads out of it to. It has
  no updater and no crash reporter, and its smoke test
  (`apps/desktop/test/smoke.ts`) checks the window loads the engine's page
  and the engine stops with it.

## 7. Supply chain & install integrity

- **`scripts/install.sh`** trusts GitHub and this repo, as `git clone` does:
  it checks out the newest release tag on `main`. What it fetches elsewhere
  is verified: Homebrew formulas by sha256, the Go binary against the
  release's `checksums.txt`, models against pinned sha256s. If Homebrew is
  missing and you agree, it runs Homebrew's own installer, unpinned, as
  brew.sh says to. On Linux it uses the system's git and ffmpeg and
  downloads Bun's release zip, checked against a sha256 pinned in the
  script.
- **`scripts/install.ps1`** (Windows) trusts GitHub the same way. Git and
  ffmpeg come from winget, which checks each installer's hash; Bun's zip
  and the Go binary are checked as above.
- **The Homebrew formula** pins each release's source tarball by sha256.
  CI opens the PR that bumps it and a person merges it. `bun install`
  inside it is checked against `bun.lock`.
- **Release binaries aren't signed or notarized yet** (#159). The
  installers download with `curl` and `Invoke-WebRequest`, which add no
  quarantine flag or Mark of the Web, so Gatekeeper and SmartScreen don't
  check them; their integrity comes from `checksums.txt`. A browser
  download is flagged, and the README says what the user sees.
- **Updates are never automatic.** A silent updater would be unannounced
  network activity and a way to compromise every install at once. That
  holds for the desktop app: no updater ships in it.
- **The workspace's packages.** The page's libraries (React, Tailwind,
  Radix and a Markdown renderer) are npm packages pinned by `bun.lock`.
  They're bundled into static files on this computer, and the page loads
  nothing from the network when it runs. Electron is pinned to an exact
  version in `apps/desktop`'s own `bun.lock`, outside the engine's
  workspace, so only someone who runs the desktop app fetches it. Its
  binary comes from Electron's release on GitHub the first time the app is
  run, through the package's own script, which checks it against the sums
  the `electron` package ships.
- **Claude's Agent SDK** (`@anthropic-ai/claude-agent-sdk`, in
  `packages/agents`) is the one dependency that isn't open source:
  Anthropic publishes it under its own terms. It's pinned to an exact
  version, checked against `bun.lock`, and loaded only when a Claude turn
  starts, so nothing else needs it. The copy of Claude Code it bundles
  (about 400 MB a platform) is left out of the install by the `overrides`
  in `package.json`. It starts the `claude` the user installed, signed in
  as they are, and that program talks to its provider as it does from a
  terminal.

## 8. Known privacy issues — open, unresolved

1. **The agent sees what it asks for.** A transcript of a private recording
   goes to a cloud model if the agent uses one. Local-model agents avoid it.
2. **Stills sit in temp folders** until macOS clears them.
3. **Backups** (Time Machine, sync tools) copy `data.db` and renders like any
   other file.
4. **`models pull` tells the host** (Hugging Face, GitHub, Google for Chrome) which file you
   fetched, from your IP, at that time. Disclosed, user-run, still a leak.
5. **The dictionary can be more sensitive than it looks**: client names,
   codenames, people's names.
6. **Remote access sends stills and previews to the device you opened it
   on.** That's footage leaving this computer because you asked for it. Over
   a network that doesn't encrypt it, someone on that network can read
   them, and the link's token with them. Not built yet, and not decided:
   remote access either requires an encrypted network, or this risk is
   accepted and stated here ([§6](#the-workspace)).

## 9. Hardening roadmap

1. A compiled, signed engine binary (blocked on `onnxruntime-node`'s dylib,
   [ARCHITECTURE.md §11](./ARCHITECTURE.md#11-packaging)).
2. A CI check that runs every tool on fixtures with the network denied and
   fails on any non-loopback connection.
3. Delete stills when the MCP session ends.
4. whisper-server on a Unix socket instead of a loopback port.
5. GitHub private vulnerability reporting, so [SECURITY.md](../SECURITY.md)
   is backed by Advisories.

## 10. Reporting a vulnerability

Don't open a public issue. Report privately to
bhattacharjeenirjhar26@gmail.com; [SECURITY.md](../SECURITY.md) has the
details.
