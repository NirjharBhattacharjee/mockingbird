# mockingbird — the workspace

> **Status:** design, agreed 2026-12-08. Nothing on this page ships yet. Each
> phase in [#367](https://github.com/NirjharBhattacharjee/mockingbird/issues/367)
> updates it in the PR that builds that part.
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

Threads live outside `.git` because an agent refuses to edit files under it
(measured on #364). Footage and assets are never copied per thread. A
thread's folder holds links to the project's `footage/` and `assets/`
(junctions on Windows), so a clip's path such as `../../footage/take1.mov`
finds the same file from any thread, and a file imported later is in every
thread at once. Imported files are read-only.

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

A question reaches the user two ways: the agent's own request, and the
engine's, when a tool needs the user's own answer (approving a look). Both
appear in the conversation and the user answers there.
