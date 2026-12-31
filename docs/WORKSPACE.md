# mockingbird — the workspace

> **Owner:** bhattacharjeenirjhar26@gmail.com

The workspace is mockingbird with a window. It's for people who edit video
and have never heard of git or MCP: they talk to an agent, see what it
changed in pictures, and go back when they don't like it. The engine and its
tools ([ARCHITECTURE.md](./ARCHITECTURE.md), [MCP.md](./MCP.md)) stay as they
are and stay usable without it.

This page holds the rules and the traps. How each part works is in the
comments beside its code.

## 1. What a user sees

- **Projects.** A project is a folder holding one video or several, with the
  footage, assets and renders they use, and its versions in a hidden folder.
- **Threads.** A conversation with an agent about a video, on its own copy of
  the edit, so two never overwrite each other. Every project's are in one list,
  each naming its project, with the ones that wait for the user on top.
- **Versions.** Every save is a version: the user sees before and after as
  stills, can go back to any one, and can keep a thread's as the video's
  current one.
- **The side panel.** Four tabs beside the conversation, always there: Video,
  Files, Side chat and Changes.
- **The preview.** In Video: the thread's video, where a caption, text or b-roll can be
  selected in the picture and changed there.
- **The bottom pane.** One row of tabs under the conversation: the timeline,
  then a page for each part of a grade. A clip is at the same place along on
  every tab. On the timeline it may sit lower, under the titles and overlays.
  Opening a grading page brings the preview up beside it.
- **The timeline.** Titles, overlays, clips, each clip's voice, music and
  captions, each on its track, with the voice and the music drawn as sound
  waves. Over them, a bar with play, the time to the frame, Split and the zoom.
  Add from Files, trim, split, reorder, delete.
- **Files.** Each project's footage, pictures, music, fonts and finished
  videos, as a tree. The open project's is the Files tab. Any other project's
  opens from the list, over the page.
- **Agents.** The agent CLIs on this computer, and what they used.
- **Side chats.** More conversations in a project, each with its own copy of
  the edit, answering while the open thread's agent works. All of them are in
  the Side chat tab, one at a time, picked from the menu its name opens.
- **The grading pages.** The open clip's grade by hand, with a match to a
  reference ([COLOUR.md §11](./COLOUR.md#11-the-colour-tab)).
- **Colour notes.** What's kept about colour from one video to the next
  ([MCP.md](./MCP.md#colour-notes)), from the Colour tab: each with its date
  and whose word it is, to say yes to or forget.

## 2. Rules the workspace is built inside

These sit beside [ARCHITECTURE.md §2](./ARCHITECTURE.md#2-core-principles)
and carry the same weight.

1. **No git words in the UI.** No commit, branch, merge, SHA or worktree in
   anything a user reads. The words are version, thread, go back, keep, so
   the tab with what an edit changed is Changes, not Diff.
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

In `apps/web/src/lib`, read these first:

- `transport.ts`: every call to the server, and what the page does when it
  loses the engine.
- `context.ts`: the state and actions the components share.
- `editor.tsx`: what the player, the timeline and the versions share.
- `surfaces.ts` and `layout.ts`: what the side panel and the dock show, and
  their sizes.

## 4. Where things live

| What | Where |
|---|---|
| A project's footage, assets, renders | the project folder: `footage/`, `assets/`, `renders/` |
| A video's edit: `project.json`, its pages and the pictures they show, its look, the source of its graphics | the project folder, `videos/<name>/`, the only part that's versioned |
| Versions | a git repository inside the project folder. What only a deleted thread's versions held is cleared once it's an hour old, with anything else no version names any more: when a thread is deleted, or at the next start. Thousands of files of versions are packed into one then too. git's own tidying is off, since it can forget a thread whose folder is away (#1362) |
| Threads | `~/.mockingbird/threads/<project>/<thread>/`, one git worktree each. Stills an agent takes with `frames`, and the pictures `scopes` and `color_grade` make for it to look at, are in its hidden `.stills/`, where it can open them without asking the user: in no version, and all but the newest 10 calls' go once an hour old, unless the edit uses them (#969). Settling a thread, or archiving its project, clears its previews and every still the edit doesn't use; a full render stays (#1362) |
| Projects, threads, conversations, usage | `~/.mockingbird/workspace.db` |
| Files attached to a message from a browser | `~/.mockingbird/uploads/<id>/`; one whose sending stops part way is removed, one taken off its message before it's sent is removed then if nothing names it (#570), and at each start one over a day old that nothing names is (#588) |
| A file added to the library from a browser, on its way in | `~/.mockingbird/uploads/`, removed when the library takes or refuses it, unless a message carries it |
| Stills the page shows (timeline, before and after) | `~/.mockingbird/cache/stills/`, held to 100 MB, the oldest made going first; checked at most every 30 seconds, and a half-written still over an hour old is removed |
| The frame a graded still is made from | `~/.mockingbird/cache/frames/`, held to 40 MB the same way, so graded moments never push the thumbnails out |
| How loud each clip and sound is all along, to draw its sound wave: 360 kB for an hour, no sound that can be played | `~/.mockingbird/cache/waves/`, held to 50 MB the same way |

An agent can cut an attached file where it is, so an upload can be the only
copy of a video's footage. The start's sweep keeps a folder named by a
conversation, the page's settings, any object in a project's git, or any file
or link in a project's or thread's folder, archived projects and threads the
workspace has lost included. It reads SVGs and other text files, even in the
library and the renders, never `node_modules`. It keeps them all when
something can't be read: a project folder that can't be found, a file over
64 MB that isn't media, git failing. It runs after the server is up, and
answers other requests as it goes: the conversations are read once, about a
megabyte at a time, however many uploads there are (#892). Just before a
folder goes they're asked once more, so one named in a message sent
meanwhile stays.

Footage and assets are never copied per thread. A thread's folder holds links
to the project's `footage/` and `assets/` (junctions on Windows), so a clip's
path such as `../../footage/take1.mov` finds the same file from any thread,
and a file imported later is in every thread at once. Imported files are
read-only, and so is a clip a keep copied into the project, so writing over
it from a thread's link (or, where Windows allows none, its read-only copy)
fails. A clip made again gets a new name. A kept clip shares the thread's
disk space where the disk can; elsewhere it's copied while the server goes on
answering (#1077).

### Decisions and traps

- A version holds the edit, the source of its graphics and the small files
  its pages show, never footage, assets, renders or anything hidden. The
  rules are in `packages/versions/src/holds.ts` and `plays.ts`.
- Threads live outside `.git` because an agent refuses to edit files under it.
- An agent followed a thread's `footage/` link to the project's own copy and
  deleted a file there (#400). That's why `edit`, `render`, `motion`, `look`
  and `screen_*` won't write outside the thread.
- Footage isn't versioned, so a picture of an old version comes from today's
  files and says when they've changed.
- No picture is shown when the captions on it could be wrong.
- The server runs on one thread, so git work and large copies mustn't block it.
- git is found by `packages/versions/src/program.ts` and nowhere else: the first
  one on the PATH that runs and is 2.29 or later, never Apple's stand-in, which
  opens an install window each time it's run. The server looks once before it
  listens, then every five seconds while there's none, so installing it needs no
  restart. One that goes meanwhile is looked for again at once, as another may be
  there. With none, the page says what's missing, what needs versions is refused
  in the same words, and a video in no project is edited as ever (#1361).
- Full renders are the user's and are never removed. Only files `render`
  named as drafts are.
- "Delete all" in the settled threads takes only those with nothing to lose. The
  engine says which (`safe`, `apps/daemon/src/workspace/stays.ts`): no edit the
  project hasn't got, no other file that's only there (a preview or a look board
  can be made again), and all of it could be checked. It asks again just before
  each goes (#1362).
- A project is taken off the list, with its threads, only when its folder was
  deleted or moved. A folder that may be on a drive that's out stays (#1362).
- An upload can be the only copy of a video's footage, so the clean-up keeps
  one it can't check. It doesn't read a copy of a project, or a file outside
  every project and thread.
- The page never applies a change before the server says yes, and it can't
  approve a look. The button for the full video is the user's yes to it.
- There's no dock (the bottom pane) below 1024 px. There the timeline is under
  the player, and Colour is a fifth tab in the side panel. In a window that's
  widened with Colour picked, Video shows.
- In code and in saved settings the Files tab is `library` and Changes is
  `review`, the names they had. `surfaces.ts` reads every shape the settings
  have had, and `layout.tabs` is only read, so a window with an older page
  still finds its own.
- The player is in the Video tab, so that tab is always on the page. The others
  are put on it when they're first picked, then stay, hidden. Colour doesn't:
  hidden, it would still drive the player's picture.
- The video pauses when it goes out of sight: another tab picked, the side panel
  shut, or the conversation shown in a narrow window. Play in the dock brings
  the Video tab back. A sound playing in Files pauses the same way.
- A restarted engine has a new token, so an old page must be opened again from
  the printed link.

## 5. Agents

`packages/agents` has one interface over the agent CLIs, and a driver for
each family:

| Agent | How it's driven |
|---|---|
| Claude Code | Anthropic's Agent SDK, which runs the user's `claude` |
| Gemini CLI, OpenCode and other ACP agents | the Agent Client Protocol over stdin and stdout (`acp.ts`) |
| Codex | `codex app-server` (`codex.ts`) |

Gemini CLI needs a paid Gemini API key or Gemini Code Assist Standard or
Enterprise. Google
[stopped serving it to personal accounts](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals)
on 18 June 2026, Google AI Pro and Ultra included. The Agents page shows it as
Installed whichever account it has: mockingbird doesn't check.

The Agent SDK isn't under an open-source licence
([SECURITY_PRIVACY.md §7](./SECURITY_PRIVACY.md#7-supply-chain--install-integrity)).

What the agents can't do, and what isn't known:

- The page names no default agent, and mockingbird can't tell whether one is
  signed in.
- Gemini CLI and OpenCode can't be told to turn off a tool server the user
  set up, and their model and effort can't be chosen.
- A Gemini thread stops a call to mockingbird after ten minutes, so a long
  render or transcription is cut off: the Agent Client Protocol has no setting
  for it.
- The engine's own question about a look may not reach them. Nobody has
  checked.
- The Codex driver is built but isn't in the picker, and no real Codex turn
  has been recorded.
- Only Claude Code's usage is recorded. No Gemini CLI turn has been.
- A second copy of mockingbird's tools can't always be shut out (#418). The
  Claude driver leaves out mockingbird's own plugin's. A copy under another
  plugin's name is refused only when the agent asks permission for it, so one
  the user already allowed, or an agent with permissions bypassed, can use it.

## 6. Running and testing it

```sh
mockingbird workspace            # serves the workspace and prints its link
cd apps/desktop && bun install && bun run start    # the desktop window
```

`mockingbird workspace` listens on `127.0.0.1`, on any free port or `--port`'s,
until Ctrl+C or its terminal window is closed (`nohup` keeps it running then).
The link it prints carries the token. `--json` prints `{"url","port","token"}`
as one line and stops when its standard input closes: that's how the desktop
app runs it. The page is built the first time it's asked for, and again at a
start that finds its source newer than the build (`bun run build:web` builds it
by hand).

`MOCKINGBIRD_PROJECTS` moves where a new project's folder is made, and
`MOCKINGBIRD_SCRIPTED=1` adds a scripted agent that plays a fixed reply, for
trying the workspace with no agent installed.

With `?fake` in its address the page uses a server that lives in the page
(`apps/web/src/dev/fake.ts`), and a test sets `window.slowFake` to a number of
milliseconds for a change by hand that takes that long to save. The page's
tests, which need ffmpeg and Chrome:

```sh
MOCKINGBIRD_INTEGRATION=1 bun run test apps/web/test
```

The desktop app is its own package, so installing the engine never downloads
Electron. Its installers aren't signed, notarized or published. Building and
running them is in [apps/desktop/README.md](../apps/desktop/README.md).
