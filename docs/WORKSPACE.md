# mockingbird — the workspace

> **Status:** design, agreed 2026-12-08. Projects, threads and the
> conversation with an agent are built, in a desktop window or a browser
> ([§6](#6-running-it)). Versions in pictures, the preview, the timeline,
> the library's view and the agents panel aren't yet. Each phase in
> [#367](https://github.com/NirjharBhattacharjee/mockingbird/issues/367)
> updates this page in the PR that builds that part.
> **Owner:** bhattacharjeenirjhar26@gmail.com

The workspace is mockingbird with a window. It's for people who edit video
and have never heard of git or MCP: they talk to an agent, see what it
changed in pictures, and go back when they don't like it. The engine and its
tools ([ARCHITECTURE.md](./ARCHITECTURE.md), [MCP.md](./MCP.md)) stay as they
are and stay usable without it.

## 1. What a user sees

- **Projects.** A project is a folder holding one video or several, with the
  footage, assets and renders they use. An archived project leaves the list,
  and opening its folder again brings it back.
- **Threads.** A thread is a conversation with an agent about a video. Each
  thread works on its own copy of the edit, so two threads never overwrite
  each other. A finished thread is settled, which archives it.
- **Versions.** Every save is a version. The user sees before and after as
  stills, can go back to any version, and can keep a thread's version as the
  video's current one.
- **The preview.** A caption, text, b-roll or clip can be selected in the
  picture and changed there.
- **The timeline.** A thin strip under the preview that expands to a full
  view: trim, split, reorder, delete.
- **The library.** Footage, assets (fonts, pictures, music) and renders.
- **Agents.** The agent CLIs on this computer, each one's own plan limits,
  and what they used.

## 2. Rules the workspace is built inside

These sit beside [ARCHITECTURE.md §2](./ARCHITECTURE.md#2-core-principles)
and carry the same weight.

1. **No git words in the UI.** No commit, branch, merge, SHA or worktree in
   anything a user reads. The words are version, thread, go back, keep.
2. **Pictures before words.** A change is shown as stills first. The
   sentence describing it comes second.
3. **One UI.** The workspace is a web app the engine serves. The desktop app
   (`apps/desktop`, Electron) opens a window on it and starts the engine. It
   holds no editing logic and loads nothing but the engine's own page.
4. **The user's own agents.** mockingbird starts the agent CLIs the user
   already has (Claude Code, Gemini CLI, Codex, any ACP agent) and never
   ships a model, a key or an account of its own. No agent is required: the
   workspace still opens, shows versions and edits by hand without one.
5. **It reports, it never meters.** The workspace may show what the user's
   own agent used and the limits that agent's provider set. mockingbird
   limits nothing by those numbers and sends them nowhere.
6. **It listens on this computer.** The server binds `127.0.0.1` and wants a
   token on every request. Another device can reach it only after the user
   turns remote access on ([SECURITY_PRIVACY.md §6](./SECURITY_PRIVACY.md#the-workspace)).
7. **It never checks for updates** and makes no call out. The network rules
   in [ARCHITECTURE.md §9](./ARCHITECTURE.md#9-everything-is-local) hold for
   the desktop app too.
8. **Headless-testable.** The server and the UI are tested with a scripted
   agent and the pinned headless Chrome. No test needs a signed-in agent, a
   window or the user's own projects.

## 3. The parts

```
apps/desktop    Electron: window, menus, file dialogs, starts the engine
apps/web        the UI: React and TypeScript, Tailwind, shadcn/ui, bundled by Bun
apps/daemon/src/workspace/   the server: projects, threads, agent runs, previews
packages/wire                what the server and the page say to each other
packages/versions            versions and threads, on git
packages/agents              one interface over the agent CLIs
packages/store               workspace.db, beside data.db
```

The window loads the page from the engine's server over loopback, and they
talk over HTTP and one WebSocket. The server keeps each agent run's events,
so reloading the page or switching threads loses nothing.

Tailwind and shadcn/ui are for `apps/web` only. Motion pages, the kit and
the styles stay canvas and hand-written CSS, because they are what ends up
in a rendered video.

## 4. Where things live

| What | Where |
|---|---|
| A project's footage, assets, renders | the project folder: `footage/`, `assets/`, `renders/` |
| A video's edit: `project.json`, its pages, its look | the project folder, `videos/<name>/`, the only part that's versioned |
| Versions | a git repository inside the project folder |
| Threads | `~/.mockingbird/threads/<project>/<thread>/`, one git worktree each |
| Projects, threads, conversations, usage | `~/.mockingbird/workspace.db` |
| Files attached to a message from a browser | `~/.mockingbird/uploads/` |
| Stills the page shows (timeline, before and after) | `~/.mockingbird/cache/stills/` |

Threads live outside `.git` because an agent refuses to edit files under it
(measured on #364). Footage and assets are never copied per thread. A
thread's folder holds links to the project's `footage/` and `assets/`
(junctions on Windows), so a clip's path such as `../../footage/take1.mov`
finds the same file from any thread, and a file imported later is in every
thread at once. Imported files are read-only.

Beside the conversation the page shows the thread's video (#382), from
`GET /api/threads/:id/video`: its renders (the `render` tool writes
`<project>-render-N.mp4` beside the project file, and a draft
`<project>-draft-N.mp4`; a file still being written, or one the project
plays, isn't listed), its last 30 versions with what each changed, and
a timeline per project file. A render says which video it's of when its
name starts with a project file's name, or when its folder holds only one. A timeline also says where things sit in the
picture (#387). A text has `y`, the height of its middle from 0 at the top
to 1 at the bottom. An overlay has `box`, the part of the picture it sits
in, when it has one, and `follows` when that box moves with something in
the picture. The video has `captionsY` when its captions are on. A text or
captions with no place of their own are at 0.7, the same default the
render uses. A still is one ffmpeg frame, cached by the
source file's path, size and time, with three made at once at most; with
no ffmpeg the page shows none. Going back restores a version in the
thread as a new version. Keeping saves the project folder's own work, then
makes the thread's edit the project's as a version titled `Kept: <thread>`,
so the project's edit before it can be gone back to. While the agent is
working both are refused with a 409 and a sentence saying to wait, and the
user asks again once it's done. Keeping also copies into the project folder
any file the thread made that its edit plays and no version holds, such as
a motion clip. The agent is told to make every change in the project
file and to render that file, because a render of a footage file on its
own lands in the library and the page shows none of it.

The user can change the video by hand on its timeline too (#384).
`POST /api/threads/:id/edit` takes the edit tool's own operations and lets
five through: `trim`, `split`, `move`, `remove`, and a `set` of a text's
words and times, an overlay's times or a sound's start. A trim or a split
past the end of a clip's footage is refused when ffprobe can measure it,
since the edit tool would take it and only the render would fail. A change
made in the picture (#387) goes the same way. A `set` may also carry a
text's `y` or an overlay's `box`. One more operation, `captions`, is the
page's own. It moves the captions up or down, and the server turns it into
the edit tool's `set` of the captions with everything else about them kept.
A place has to be inside the picture, and a box at least a hundredth of it
each way. A box that follows something can't be moved by hand, and a video
without captions has none to move. Each of those is refused with a
sentence saying why.

The page marks each of these over the player at the moment the playhead
is on, and a mark can be clicked, dragged or moved with the arrow keys. An
overlay that follows something isn't marked, because its box isn't where
it is at that moment. It's selected on the timeline, which says why it
can't be moved. A
text's and the captions' marks are estimates: a band a tenth of the picture
tall, about as wide as the words, since the engine doesn't yet say what it
measured. The player's own controls cover the bottom of the picture, so
captions near it are selected from the timeline's Captions row first. The
operations are applied
all or none to the thread's project file and saved as one version, so a
change by hand is gone back to like any other. The server then renders a
draft for the page. It starts the thread's own engine the way an agent
gets it and calls its `render` tool with `draft: true`.
`POST /api/threads/:id/render` asks for a draft with no change. A thread
has one draft on its way at a time. A new change by hand stops the one
running and starts again. A message to the agent stops it too, before the
turn starts, because the agent renders in the same folder and a stopped
draft's leftovers are told from the agent's renders only by which came
first. Closing the workspace stops them all, the engine's ffmpeg included,
and none starts after. The page hears `render` messages on the socket
when a draft starts, how far along it is whenever the engine says, and
when it's done or why it failed. The `render` tool reports no progress
yet, so today the page hears the start and the end. Both routes wait while
the agent is working. A video with titles or graphics still needs its look
approved in the conversation before a draft of it is made, and the page
can't approve one.

## 5. Agents

`packages/agents` has one interface (start or resume a session in a folder,
send a turn, stream events, answer a request, stop) and a driver per family:

| Agent | How it's driven |
|---|---|
| Claude Code | Anthropic's Agent SDK, which runs the user's `claude` |
| Gemini CLI, OpenCode and other ACP agents | the Agent Client Protocol over stdin and stdout |
| Codex | `codex app-server` |

The Agent SDK is under Anthropic's commercial terms, not an open-source
licence. It's loaded only when the user picks Claude, and nothing else in
the workspace depends on it.

The Claude driver and the ACP driver are built. Codex isn't yet. An agent
that isn't installed is listed and can't be picked, with the reason.

The ACP driver (`packages/agents/src/acp.ts`) starts the user's own
program, `gemini --acp` or `opencode acp`, in the thread's folder and
exchanges JSON-RPC messages with it, one a line. Another agent that speaks
the protocol is one more line there. This is what the driver does:

- **What the agent is given.** The thread's folder, mockingbird's tools as
  a program it starts itself (`mockingbird mcp`), and the user's message.
  The driver tells the agent it can't read or write files for it and has no
  terminal, so the agent uses its own tools under the permissions the user
  gave it. Any other request from the agent gets a no.
- **Instructions.** The protocol has no place for them, so they go in front
  of the first message of a new conversation.
- **What shows in the conversation.** The agent's text and its tools, as
  with Claude. Its thoughts, its plans and any kind of update the driver
  doesn't know are left out.
- **Questions.** When the agent asks to run a tool, the question shows in
  the conversation. A yes picks the agent's "allow once" option and a no
  its "reject once", so one yes never becomes a standing permission. An
  agent that offers neither gets no answer and its turn ends, saying why. Every
  tool the agent asks about is a question, mockingbird's own included.
- **Stop.** The driver sends the protocol's cancel. An agent that hasn't
  ended the turn two seconds later is closed, which ends it.
- **Carrying a conversation on.** An agent that can load a session (Gemini
  CLI and OpenCode both say they can) runs for one turn at a time: each
  turn starts the program, loads the conversation and ends the program, so
  nothing is left running between turns. An agent that can't load keeps
  its program between turns, because the conversation lives nowhere else,
  until the thread changes agent or the workspace closes. If the agent no
  longer has the conversation, the turn starts a new one. OpenCode says
  that with the same error as a passing fault, so a load that fails is
  tried once more first.
- **When it goes wrong.** An agent that isn't installed, isn't signed in,
  can't start or ends mid-turn fails the turn with a sentence that says
  what to do, such as running it once in a terminal to sign in.

Model and effort can't be chosen for these agents yet, and their usage
isn't recorded.

A question reaches the user two ways: the agent's own request (to run a
tool, or to choose between options), and the engine's, when a tool needs
the user's own answer (approving a look). The engine asks through the
agent's client and never through the model, as it does in any MCP client,
and the driver puts that question in the conversation. Both kinds wait
there for the user, and a turn that ends first answers them no. With an
ACP agent the engine's question goes to that agent's own client, and the
protocol gives the driver no message that carries it. Whether it reaches
the user then depends on the agent, and that hasn't been checked for
Gemini CLI or OpenCode.

Every agent is told where it is: the user may not be technical, versions
are saved for them, and git is never mentioned or touched.

## 6. Running it

```sh
mockingbird workspace            # serves the workspace and prints its link
cd apps/desktop && bun install && bun run start    # the desktop window
```

`mockingbird workspace` listens on `127.0.0.1`, on any free port unless
`--port` names one, until Ctrl+C. The link it prints carries the token.
`--json` prints `{"url","port","token"}` as one line and stops when its
standard input closes: that's how the desktop app starts it and stops it.
The page is built the first time it's asked for (`bun run build:web`
builds it by hand).

The desktop app (`apps/desktop`) is its own package, outside the engine's
workspace, so installing the engine never downloads Electron. There is no
installer yet: it runs from a checkout.

`MOCKINGBIRD_PROJECTS` moves where a new project's folder is made, and
`MOCKINGBIRD_SCRIPTED=1` adds a scripted agent that plays a fixed reply,
for trying the workspace with no agent installed.
