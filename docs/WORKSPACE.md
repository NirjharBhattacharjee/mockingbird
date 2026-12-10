# mockingbird — the workspace

> **Status:** design, agreed 2026-12-08. Projects, threads, the
> conversation with an agent, each project's library and the agents view
> are built, in a desktop window or a browser ([§6](#6-running-it)).
> Versions in pictures, the preview and the timeline aren't yet. Each phase in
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
  footage, assets and renders they use, and its versions in a hidden folder.
  Opening a folder that's already open goes to it. Archiving, asked first,
  takes a project off the list until Archived projects brings it back. One
  whose folder moved says so, and Find its folder opens it where it is now.
- **Threads.** A conversation with an agent about a video, on its own copy of
  the edit, so two never overwrite each other. A new one is numbered until
  its first message names it, and starts with the agent, model and effort the
  last one used (in that project, else anywhere) while that agent is
  installed. The page names none. With none used yet, it's the first
  installed one, with "Default model" and "Default effort". A new window
  opens the one opened last. A finished one is settled, listed under Settled
  threads (asked first if its edit was never kept, #441), and Delete, after a confirm, removes its folder and versions.
- **Versions.** Every save is a version. The user sees before and after as
  stills, can go back to any version, and can keep a thread's version as the
  video's current one.
- **The preview.** A caption, text, b-roll or clip can be selected in the
  picture and changed there.
- **The timeline.** A thin strip under the preview that expands to a full
  view: add from the library, trim, split, reorder, delete.
- **The library.** Each project's footage, pictures, music, fonts and
  finished videos, opened from the project in the list. Footage and
  pictures show as thumbnails, a clip or a sound plays there, and Add files
  or a drop on it brings more in.
- **Agents.** Opened from the bottom of the list and shown over the page.
  It lists the agent CLIs on this computer, whether each is installed (not
  whether it's signed in, which mockingbird can't tell) and its version,
  what an agent said about its own plan's limits, and what the
  agents used on the user's videos: a chart of the last 14 days, then by
  model, then by project and thread.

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
so reloading the page or switching threads loses nothing. While a turn
runs, the conversation ends in a line saying what the agent is doing
(#398): rendering the video or making a preview while its `render` runs,
reviewing the video while a reviewer works, the name of any other tool it's
running, and "Working" while it thinks or writes, with how long the turn
has run. A message sent while the agent works stays in the box with a line
saying to wait or stop it, and what's typed in the box is kept in the tab's
session storage (text only, never files), so a reload doesn't lose it. A
step cut off by Stop reads "Stopped", and the turn's end names the steps
done before it.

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
| Files attached to a message from a browser | `~/.mockingbird/uploads/`; one whose sending stops part way is removed |
| A file added to the library from a browser, on its way in | `~/.mockingbird/uploads/`, removed when the library takes or refuses it, unless a message carries it |
| Stills the page shows (timeline, before and after) | `~/.mockingbird/cache/stills/`, held to 100 MB, the oldest made going first |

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
plays, isn't listed, and of each video's drafts only the newest is), its
last 30 versions with what each changed in plain words, under a heading
that sums them up, with no path and no name of a file mockingbird made
(the user's own files keep their name, never their folder; #405, #406),
and a timeline per project file. A render says which video it's of when
its name starts with a project file's name, or when its folder holds only one.
The timeline shows the video the picture is of (#401): the one the user
picked, until a newer render arrives; then the one the shown render is of;
then the first video with clips, so an empty first video never hides a cut.
The agent is told which videos the conversation already has, and to put
the edit in one of them, even an empty one, unless the user asks for
another video. A timeline also says where things sit in the
picture (#387). A text has `y`, the height of its middle from 0 at the top
to 1 at the bottom. An overlay has `box`, the part of the picture it sits
in, when it has one, and `follows` when that box moves with something in
the picture. The video has `captionsY` when its captions are on. A text or
captions with no place of their own are at 0.7, the same default the
render uses. A still is one ffmpeg frame, cached by the
source file's path, size and time, with three made at once at most; with
no ffmpeg the page shows none. A change whose before and after are the
same frame of the same file, such as a title's words or an overlay's
place, has its sentence and no pictures (#425): a frame of the source
can't show what the render draws over it. A render made before its
video's project file last changed says `stale`, and the page labels it
"from before the last change" (#403); a video emptied of clips shows that
there's nothing to preview in place of the old picture. Going back
restores a version in the thread as a new version, and starts a draft of
the video it restored, as a change by hand does, when that video has
clips. Keeping saves the project folder's own work, then
makes the thread's edit the project's as a version titled `Kept: <thread>`,
so the project's edit before it can be gone back to. A thread with nothing of its own can't keep (a 409); `replaces`
names a newer project version it would replace, with what changes (none said while the thread has unsaved work), and `current` says the thread's
edit is the project's with no unsaved work there (#421). `inVideo` is the thread's version the video is now, badged "In the video"; the newest is "Latest" (#441). A render is `board` (a look board) or `final` (a full render); the engine's look question names its look's file stem, unshown, so the card shows that look's board (#420). While the agent is
working both are refused with a 409 and a sentence saying to wait, and the
user asks again once it's done. Keeping also copies into the project folder
any file the thread made that its edit plays and no version holds, such as
a motion clip. The agent is told to make every change in the project
file and to render that file, because a render of a footage file on its
own lands in the library and the page shows none of it. Agents didn't
always listen (#397), so the engine holds `render` and `edit` to the
thread. An agent that lists the thread's folder sees where its `footage`
link leads, and took the project folder's own `videos/` for the place to
edit, once deleting a file there (#400). So in a thread `edit` refuses any
project file but the thread's own, reading included, with a sentence that
says the outside file is the project's own copy, to leave it as it is, and
which file to edit instead. `transcribe` of a project is held the same
way only when it saves a `model` or `language` on it; reading the words of
any project file is allowed. The agent is also told to use paths through
the thread's folder. `motion`, `look` and the `screen_*` tools that write
files write only in the thread (#457, #472): an `out`, `outDir`, page or look
outside it, or a render in a folder the page skips, is refused with where to
put it instead. Footage read through the thread's link is fine. The
workspace starts its agents' engine with `MOCKINGBIRD_THREAD` set to the
thread's folder, and an engine started inside a thread's folder (the
user's own plugin, started by the same agent) finds the thread from
there. In a thread, `render` refuses footage on its own, a project file
the page doesn't list (one outside the thread, through a link too, or
deeper than `videos/<name>/`) and an `out` outside the thread or in a
folder the page skips (`footage`, `assets`), each with a sentence telling
the agent to render the thread's project file. That render lands beside
the project file, where the page shows it with its timeline and what
changed.

The user can change the video by hand on its timeline too (#384). `POST
/api/threads/:id/edit` takes the edit tool's own operations and lets five
through: `trim`, `split`, `move`, `remove`, and a `set` of a text's words
and times, an overlay's times or a sound's start. A trim or a split past the
end of a clip's footage is refused when ffprobe can measure it, since only
the render would fail, and so is a text or an overlay ending past the end of
the video the whole change leaves (#423). The page refuses a number it can't
use with a sentence too, and takes a comma as a decimal point. Two
operations are the page's own. `add` puts the library's footage called
`name` at the end, whole (#407). The server looks the name up in the
library's own list, so no path from the page is used, and refuses footage
ffprobe can't read or that was renamed while measured. A thread with no
video gets one, named for the project. The library's footage has "Add to
the timeline" for the open thread's shown video, and an empty timeline opens the library.
`captions` moves the captions up or down, as the edit tool's `set` of them with the rest kept. Selected, the captions list their words from
`GET /api/threads/:id/captions`, the thread's engine's `transcribe` with `words: true`; a word retyped there is a `fix_word` by its clip and `at`, alone in its change and made by the engine's own `edit` (#408); until it's in, any other change to the thread's video, a message, going back, keeping or deleting is refused; a fix unanswered after a minute is stopped, and the page says so (#450) and reads the video again, since the fix may already be written (#454). A change made in the picture (#387) is a `set` of a text's `y` or an
overlay's `box`. A place has to be inside the picture, and a box at least a
hundredth of it each way. A box that follows something can't be moved by
hand, and a video without captions has none to move. Each of those is
refused with a sentence saying why. The page sends one change at a time: a
change made while another is saved waits for it, and the timeline's fields
stay on meanwhile, so the one a person moved to keeps the keyboard (#424).
Changes still waiting when the person opens another conversation are sent
anyway, in order. A refusal of one of those is said when that conversation
is opened again, and a change made there waits for the ones still going
before it's sent (#429). A clip clicked on the short timeline is selected
and opens the rows; one dragged along it moves there, and a selected clip,
text or overlay has ends to drag (#407). A refusal's sentence goes when
something else is selected or the rows are shut, and a selection whose bar
is gone is let go of, so going back a version doesn't select it again (#416).

The page marks each of these over the player at the moment the playhead is
on, and a mark can be clicked, dragged or moved with the arrow keys. An
overlay that follows something isn't marked, because its box isn't where it
is at that moment. It's selected on the timeline, which says why it can't be
moved. A text's and the captions' marks are estimates: a band a tenth of the
picture tall, about as wide as the words, since the engine doesn't yet say
what it measured. The player's own controls cover the bottom of the picture,
so captions near it are selected from the timeline's Captions row first. The
operations are applied all or none to the thread's project file and saved as
one version, so a change by hand is gone back to like any other. The server
then renders a draft for the page. It starts the thread's own engine the way
an agent gets it and calls its `render` tool with `draft: true`. `POST
/api/threads/:id/render` asks for a draft with no change, or with `full` the
full video (#427): `render` without `draft`, behind the same look gate. A
thread has one on its way at a time. A new change by hand stops the one
running and starts again. A message to the agent stops it too, before the
turn starts, since both render in one folder and leftovers are told apart
only by age. Closing the workspace stops them all, ffmpeg included. The page
hears `render` messages on the socket: started, how far along, done or why
it failed. Both routes wait while the agent is working. A video with titles
or graphics needs its look approved in the conversation before either is
made, and the page can't approve one. A finished full render, the page's or
the agent's, is copied once to the project's `renders/` (where the project
is when it finishes) under its video's name, and the library is told. A
finished video offers Save a copy (`?download`), or in the desktop app Show
in folder (`renders/`), which says when there's no copy yet and offers the save.

What's kept and what's cleared (#426). Full renders are the user's and are
never removed. When a draft finishes, the older drafts of its video go with
their captions, unless the agent's turn runs there; the agent's own go the
next time the page lists the video while nothing runs there. Settling a
thread removes its drafts and keeps its full renders, so it shows no preview
until a new one is made. Only files `render` named as drafts, finished and
in the thread's folder, are ever removed; `render`, `motion` and
`screen_normalize` refuse to give anything else such a name.

When something is missing or damaged (#415, #428). `State` marks a project
whose folder can't be found as `missing`, and its library, keeping and
going back answer with a sentence that says so rather than git's words.
A thread whose own folder is gone says that too. `ThreadVideo` names the
videos whose project file can't be read (`damaged`), and the timeline says
the file is damaged and that a version from before can be gone back to.
It says `unsaved` when the thread holds changes no version has, such as a
version that couldn't be saved, and the newest version can then be gone
back to as well. A git lock a stopped save left is removed by a later save,
once it's 10 seconds old and no git is running (#454). The server takes
control characters out of titles and names, and notes can't hold them. A model has to be one the agent lists, when it lists any, and
a request whose body isn't a JSON object is refused in words.

Each project has a library (#392), opened from the project in the list
and shown over the page, so the thread underneath keeps its conversation
and its video. `GET /api/projects/:id/library` lists the files in
`footage/` and `assets/{pictures,music,fonts}` by kind (a text or the
captions can be set in a font there, by its file's name: #396), each with
its name, size, length (footage and music), when it came in and address,
and the project's finished videos, its own and its threads', newest first.
A draft isn't one. One made in a thread says which and is served by its
routes; copied to `renders/` (same size, time, ends) it's listed once, as the project's.
`POST /api/projects/:id/library` takes `{ files }`, full paths on this
computer, and brings each in with the same import `mockingbird projects
import` uses: footage to `footage/`, the rest to its folder under
`assets/`, a file the library already holds left alone, a different file
of the same name numbered. It answers per file, so one that can't come in
doesn't lose the others. A refusal is a sentence that names the file: one
that isn't a file here, isn't video, sound, a picture or a font, is empty,
or is footage ffprobe can't read. A name loses a first dot, and the page
says when a file came in under another name. The desktop app gives the page a file's path. A plain
browser uploads it first, and that copy is removed once the file is in or refused (`keep: true`
keeps a refused one for the message it's attached to). The copy into the library, like one to
`renders/`, is a clone on one disk, doesn't hold the server from another, and is hidden until
whole (a crash's leftover goes at a start an hour on). A listing runs a few ffprobes at a time.

Every thread reads the project's `footage/` and `assets/` through links,
so a file is in each of them as soon as it's in. A project opened from a
folder that had no `footage/` or `assets/` gets the folder on its first
import, and its threads are linked to it then. Every open page hears
`{ type: "library", project }` on the socket when a library gets a file it
didn't have, and one showing that library asks for it again. A finished
video is announced by nothing, so it shows the next time the library is
opened.

`GET /api/projects/:id/library/file?path=` serves a library file and `.../video?name=` a finished
video, both with `Range`, and `.../thumb?path=` or `?video=` a 480-pixel still of its first frame,
made and cached like a thread's. A drawing (SVG) is its own thumbnail. A file ffmpeg can't read, or
no ffmpeg, gives no picture, and the page shows a plain tile. What these routes will and won't read
is in [SECURITY_PRIVACY.md §6](./SECURITY_PRIVACY.md#the-workspace). A font is drawn in itself on
the page. `POST .../library/remove` and `.../rename` take `{ kind, name, to? }`, refused while a
video now or in its last 200 versions, or a graphic's page, names the file (a font by name too), or
a video can't be read, or its folder is a link (#440). Remove takes a read-only file (mockingbird's
copies are) or a link; a writable one may be the user's only copy. An attached file isn't in the
library: the message box says so and can add it. Text in an imported font isn't built.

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

The user's own agent may have mockingbird's tools set up too, such as
mockingbird's plugin for Claude Code, which starts an engine of its own,
whatever version is installed (#418). The instructions name the
workspace's engine, the tool server called `mockingbird`. A server of the
user's own named `mockingbird` is replaced by the workspace's, but one they
set up under another name isn't caught: only the instructions cover it. The
Claude driver leaves out the tools of mockingbird's plugin
(`mcp__plugin_mockingbird_mockingbird`). A copy under another plugin's name
can't be left out, since Claude Code's permission rules match a server by
its whole name, so the driver refuses its tools only when the agent asks
permission for them. The user's settings may already allow them, or the
agent may run with permissions bypassed, and then nobody is asked. The protocol for Gemini CLI and OpenCode has no
way to turn off a tool server the user set up, so there the instructions
are all, and an up to date engine still finds the thread from the folder
it was started in.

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
  what to do, such as running it once in a terminal to sign in. That advice
  comes only when the agent's own words are about signing in. When it
  refuses the account or the client, which signing in again doesn't fix,
  its words show alone (#417). The cost column in the usage tables shows
  only when some agent reported a cost.

Model and effort can't be chosen for these agents yet.

### What the agents used

An agent's `usage` event carries its session's totals so far for each
model: tokens read, written and read again from a cache, and the cost when
the agent gives one. The server (`workspace/usage.ts`) turns totals into
what was newly used. It keeps the last totals per thread and model in
`thread.usage` and takes them away from the next ones. Totals that went
down on any count mean the agent started again from zero, so the new
totals are all new. A new session id clears the kept totals. What was
newly used is added to that thread and model's row for the computer's
local day ([DATABASE.md](./DATABASE.md)), in the same step that saves the
new totals, so nothing is counted twice and nothing goes below zero. A
count that starts again and has already passed the old totals on every
number looks carried on, and then too little is counted.

Claude Code's usage is recorded, and no other agent's yet. Its totals
carry on across a session resumed in a new process (measured on 2.1.337,
where the second turn's totals were the first turn's plus its own), and
the SDK says they can start again from zero when the session's own record
saved none. The ACP driver drops OpenCode's `usage_update`. In the
recorded sessions its `used` was the size of the last request (what was
read plus what was read again) against a `size` of 200,000, which is how
full the conversation is and not what was used, and its cost was 0 both
times on a free model, so what that number means couldn't be told. No
Gemini CLI turn has been recorded, so what it reports isn't known.

The Agent SDK's stream has one message about the user's plan,
`rate_limit_event`, sent to people signed in with a claude.ai plan when
the plan's state changes. The driver passes it on as a `limit` event:
whether the limit is fine, close or reached, which limit, the share used
and when it starts again. The server keeps the last one per agent in
memory and the view shows it as a sentence. Nothing acts on it. The SDK
can also be asked for the plan's usage, which has `claude` fetch it from
Anthropic, so mockingbird doesn't ask. An agent that reports nothing gets
one sentence saying where its own numbers are: `/usage` in Claude Code,
`/stats` in Gemini CLI, `opencode stats` in a terminal.

`GET /api/agents` answers with every agent the server knows (name, whether
it's installed or the reason it isn't, the version its program printed for
`--version`, the last limit it reported) and the usage: each of the last 14 local days,
and everything recorded by model and by project and thread. The version is
read once per program file, given 5 seconds, and a request waits 1.5
seconds for it at most, so a slow or broken program shows no version and
fails nothing. The page asks again whenever a thread's state changes. No
part of mockingbird reads these numbers to allow, slow or refuse anything.

A question reaches the user two ways: the agent's own request (to run a
tool, or to choose between options), and the engine's, when a tool needs
the user's own answer (approving a look). The engine asks through the
agent's client and never through the model, as it does in any MCP client,
and the driver puts that question in the conversation. Both kinds wait
there for the user, and a turn that ends first answers them no. A question
with choices also takes a typed answer under Other, and the user can put it
aside, which answers it no. While any question waits, the page's title and
the step held on it say so. With an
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

If the page loses the engine (it stopped, or the computer slept), a line
across the top says mockingbird isn't running, and New project, New thread
and Send wait, with a typed message kept in its box. The page reconnects by
itself when the same engine answers again. An engine started again has a
new token, which the old page can't have, so the line then says to open the
link `mockingbird workspace` printed, and the page stops trying. A link
without the token, or with an old one, says the same.

The open conversation is in the address's `#`. Opening one adds a step that
Back and Forward return to, and another conversation's address put over this
window's opens that one. The token is never in the address: the server takes
it out with a redirect and keeps it in a cookie. A link in an agent's reply
opens in a tab of its own that has no hold on the workspace and isn't told
where it came from. A dialog closed any way gives focus back to the button
that opened it. A message the person sends comes into view, even from far up
the conversation. A double click on a project's New thread makes one
conversation, and on Send, one message (#411, #416).

A new project's folder takes the project's name. When the name has
characters a folder can't (`/ \ : * ? " < > |`, or a dot at either end),
the New project dialog says what it will be called before it's made. A
name that's too long, or already a folder there, is refused with a
sentence under the field, without the folder's path.

`MOCKINGBIRD_PROJECTS` moves where a new project's folder is made, and
`MOCKINGBIRD_SCRIPTED=1` adds a scripted agent that plays a fixed reply,
for trying the workspace with no agent installed.
