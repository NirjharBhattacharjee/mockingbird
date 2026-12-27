# mockingbird — the workspace

> **Status:** design, agreed 2026-12-08. Projects, threads, the
> conversation with an agent, each project's library and the agents view
> are built, in a desktop window or a browser ([§6](#6-running-it)),
> with versions in pictures, the preview and the timeline.
> **Owner:** bhattacharjeenirjhar26@gmail.com

The workspace is mockingbird with a window. It's for people who edit video
and have never heard of git or MCP: they talk to an agent, see what it
changed in pictures, and go back when they don't like it. The engine and its
tools ([ARCHITECTURE.md](./ARCHITECTURE.md), [MCP.md](./MCP.md)) stay as they
are and stay usable without it.

## 1. What a user sees

- **The layout.** The list of projects on the left, the conversation, a
  side panel of tabs beside it (Video, Colour, Review, Side chat and
  Library), and a dock under both that shows one of them. At 1024 px and
  wider every edge drags, the list folds to a rail and the dock opens, and
  the page remembers sizes and what's open.
  Side chats are tabs too, any number in a project, each answering while
  the open thread's agent works.
  Narrower, the list is a drawer and the conversation and the tabs take
  turns. How the shell works is in [WORKSPACE_SHELL.md](./WORKSPACE_SHELL.md).
- **Projects.** A project is a folder holding one video or several, with the
  footage, assets and renders they use, and its versions in a hidden folder.
  Opening a folder that's already open goes to it. A folder with projects
  inside it is refused before anything is written there, and one that can't
  be versioned is left as it was. Archiving, asked first,
  takes a project off the list until Archived projects brings it back. One
  whose folder moved says so, and Find its folder opens it where it is now, and no other.
- **Threads.** A conversation with an agent about a video, on its own copy of
  the edit, so two never overwrite each other. A new one is numbered until
  its first message names it, and starts with the agent, model and effort
  of the first of these whose agent is installed: the last picked on any
  of this project's threads, an older one included (#570), the newest
  picked in any project, what this project's last-used thread uses, then
  what the last-used thread anywhere uses. The page names none. With none used yet, it's the first
  installed one, with "Default model" and "Default effort". A new window
  opens the one opened last. A finished one is settled, listed under Settled
  threads (asked first if its edit was never kept, #441), and Delete, after a confirm, removes its folder and versions.
- **Versions.** Every save is a version. The user sees before and after as
  stills, can go back to any version, and can keep a thread's version as the
  video's current one.
- **The preview.** A caption, text or b-roll can be selected in the
  picture and changed there. A clip is selected on the timeline.
- **The timeline.** A thin strip under the preview that expands to a full
  view: add from the library, trim, split, reorder, delete.
- **The library.** Each project's footage, pictures, music, fonts and
  finished videos, opened from the project in the list. Footage and
  pictures show as thumbnails, a clip or a sound plays there, and Add files
  or a drop on it brings more in.
- **Agents.** Opened from the bottom of the list and shown over the page,
  one section at a time: Your agents, Usage, By model and By project. Your
  agents lists the agent CLIs on this computer, whether each is installed
  (not whether it's signed in, which mockingbird can't tell) and its
  version, and what an agent said about its own plan's limits. Usage has
  three figures (the 14 days, this week, the busiest day) and a line of the
  last 14 days with its area shaded in the theme's accent colour. The
  line is one small SVG (`line-chart.tsx`, no chart library) read by
  pointer or by the arrow keys, with a live readout, and the table of days
  is under "Show the numbers". By model and By project are tables.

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
| A video's edit: `project.json`, its pages and the pictures they show, its look, the source of its graphics | the project folder, `videos/<name>/`, the only part that's versioned |
| Versions | a git repository inside the project folder |
| Threads | `~/.mockingbird/threads/<project>/<thread>/`, one git worktree each. Stills an agent takes with `frames`, and the pictures `scopes` and `color_grade` make for it to look at, are in its hidden `.stills/`, where it can open them without asking the user: in no version, and all but the newest 10 calls' go once an hour old, unless the edit uses them (#969) |
| Projects, threads, conversations, usage | `~/.mockingbird/workspace.db` |
| Files attached to a message from a browser | `~/.mockingbird/uploads/<id>/`; one whose sending stops part way is removed, one taken off its message before it's sent is removed then if nothing names it (#570), and at each start one over a day old that nothing names is (#588) |
| A file added to the library from a browser, on its way in | `~/.mockingbird/uploads/`, removed when the library takes or refuses it, unless a message carries it |
| Stills the page shows (timeline, before and after) | `~/.mockingbird/cache/stills/`, held to 100 MB, the oldest made going first; checked at most every 30 seconds, and a half-written still over an hour old is removed |
| The frame a graded still is made from | `~/.mockingbird/cache/frames/`, held to 40 MB the same way, so graded moments never push the thumbnails out |

An agent can cut an attached file where it is, so an upload can be the only copy of a video's footage. The start's sweep keeps a folder named by a conversation, the page's settings, any object in a project's git, or any file or link in a project's or thread's folder, archived projects and threads the workspace has lost included. It reads SVGs and other text files, even in the library and the renders, never `node_modules`. It keeps them all when something can't be read: a project folder that can't be found, a file over 64 MB that isn't media, git failing. It runs after the server is up, and answers other requests as it goes: the conversations are read once, about a megabyte at a time, however many uploads there are (#892). Just before a folder goes they're asked once more, so one named in a message sent meanwhile stays.

A version holds the edit (every `.json`, `.html`, `.css` and `.js` outside
`footage/`, `assets/` and `renders/`) and the source of what's made for it:
any other file directly beside a video's project file, up to 5 MB, that isn't
a link, video, sound, a picture, a font or something mockingbird exports
(`.fcpxml`, `.otio`, `.srt`, a LUT) (#988). So a look's `.ts`, a `.cpp`,
a `Makefile` or a small `.blend` is kept with its video, is there in a later
thread and comes back with its version, with no list of languages to keep up
to date. Subfolders aren't read, so a build folder stays out. The one file
taken from deeper is the look the project file names, anywhere in that video's
own folder; in a thread `edit` refuses to set a look outside it, which no
version would hold (#865). mockingbird keeps a source and never builds or runs
it. A source that grows past 5 MB, or can't be read, leaves the next version.
Going back and keeping never take a source off the disk, even one that version
or thread hasn't got: it may be from before versions held them.

A version also holds the files a graphic's page shows (#867): pictures, sounds,
video, fonts, 3D and data of any kind that the page, or a script, style sheet
or data file it loads, names in the page's folder and below. The same goes for a LUT in the
video's folder that an effect names. A file goes in up to 5 MB, and a video's files up to 50 MB
together, the smallest first and then by name, so it's always the same ones. One save
takes in 50 MB at most, and the next saves the rest. What's in `footage/`,
`assets/` and `renders/` stays out, and a name put together by code can't be found.
The rules are in `packages/versions/src/plays.ts`. A project from before this
takes them in at its next save, and going back to a version that never knew of
a picture leaves it on disk. A picture on disk that no version holds is saved
in one before going back or keeping puts another over it. When a version's page shows
a file that version doesn't hold and that changed since, the title says so:
`Went back to: Intro, with "loop.mp4" as it is now`. It says the same of a file it holds
when one too big for a version is in its place, which stays. When nothing else would
change there's no new version to say it in, so going back is refused with that sentence.
History says such a file "grew too big for a version", not that it was removed. Each
changed picture is stored whole: 50 changes of a 2 MB one take 100 MB. Nothing clears
that while the project is there.

A new thread has the pictures its version holds, and gets copies of the files
its pages show that no version does: a page can't read through a link out of
its folder. Nothing hidden is ever in
a version: no name starting with a dot, and nothing in a folder named so,
however deep and whatever its type. A project made before these rules takes
them up at its next version: hidden files leave its versions and stay on disk,
and its earlier versions aren't rewritten. Going back never writes over a
hidden file, or over a file on disk that no version holds. Nothing reached
through a linked folder (a junction on Windows) is in a version, whatever its
type, and no version is written through one: going back leaves it as it is,
brings the rest, and names it in the new version's title, or is refused when
nothing else would change. The rules are in
`packages/versions/src/holds.ts`.

Threads live outside `.git` because an agent refuses to edit files under it
(measured on #364). Footage and assets are never copied per thread. A
thread's folder holds links to the project's `footage/` and `assets/`
(junctions on Windows), so a clip's path such as `../../footage/take1.mov`
finds the same file from any thread, and a file imported later is in every
thread at once. Imported files are read-only, and so is a clip a keep copied
into the project, so writing over it from a thread's link (or, where Windows
allows none, its read-only copy) fails. A clip made again gets a new name. A kept clip shares the thread's disk space where the disk can; elsewhere it's copied while the server goes on answering (#1077).

The Colour tab (#566) edits the open clip's grade by hand, one control for
every grade setting, with a wipe against the clip as shot or a reference.
Dropping a picture or video on it and pressing Match shows the clip matched
to it at once; Keep saves that as one version. The routes are
`GET /api/threads/:id/colour` (library LUTs and the references a match can
use), `POST .../colour/reference` (moves an upload into the project's
`references/`) and `POST .../colour/match`; the match is refused while the
agent works. How it works is in [COLOUR.md §11](./COLOUR.md#11-the-colour-tab).
The desktop app decodes video in software, so its live view reads a file's
range and matrix tags as the render does (#639).

Beside the conversation the page shows the thread's video (#382), from
`GET /api/threads/:id/video`: its renders (the `render` tool writes
`<project>-render-N.mp4` beside the project file, and a draft
`<project>-draft-N.mp4`; a file still being written, or one the project
plays, isn't listed, and of each video's drafts only the newest is), its
last 30 versions with what each changed in plain words, under a heading
that sums them up, with no path and no name of a file mockingbird made
(the user's own files keep their name, never their folder; #405, #406),
and a timeline per project file.
With more versions than that it says how many there are (`count`), and `?shown=` asks for more: the page's "Show older" adds 30 each time (#568). In a thread with more than one video, each change starts with the video it's in ("In Film: …"). A project file that stops reading as a project, and one that reads again, are said as "The project file was damaged" and "The project file was repaired". A source path an older project gave from the thread's top folder and the path `edit` mends it to are one file, not a change. A render says which video it's of when
its name starts with a project file's name, or when its folder holds only one.
The timeline shows the video the picture is of (#401): the one the user
picked, until a newer render arrives; then the one the shown render is of;
then the first video with clips, so an empty first video never hides a cut.
The agent is told which videos the conversation already has, and to put
the edit in one of them, even an empty one, unless the user asks for
another video. The versions and what keeping would do are read from git
once for each state of the thread and its project (their latest version and
unsaved work), and kept until one changes: every page asks again whenever
anything changes anywhere, and reading them each time held the whole server
for 100 ms (#559). Reading them afresh takes one `git status` of each
folder before and after, one `git log` of each folder's history (#619), and one more of
the files the thread's own versions changed (#987). Once the project has a
version the thread hasn't, one `diff-tree` says how each version differs from
it in those videos, and one `ls-tree` whether it has them. What several steps
of one answer, or of a keep, ask of git's history is asked once (`askOnce`, #1150), and
a save drops what it changed; what's on disk is asked every time. Each of
these reads has 10 seconds, since the server answers nobody while git runs
(#1092). One that takes longer is ended and none after it is started: the page
says the versions took too long to read, git isn't asked about that thread for
30 seconds, and the page asks once more by itself after that. So a git that hangs
holds the server for 10 seconds at a time, and one that's slow but finishes for
as long as its runs take, since they have no limit together. A run that saves
has none either. Any git run on the server's thread that takes over 2 seconds
is logged, without paths, names or notes. Saving a version is five git runs however many files changed:
`ls-files` for what the last one held, `add -A`, `diff --cached --raw` for
what changed, one `cat-file --batch` for the project files' text, and
`commit`; sources beside a project file take one more `add`, and files that
leave the versions an `update-index` (#988). A folder holding its own `.git` is
listed as added, with no text read. New project's ten git runs don't hold
the server (#629): the same steps the command line runs in turn are run
there with `Bun.spawn`, so other requests are answered meanwhile. Of two
New projects with the same name only one makes the folder, and the other
is told it's taken; nothing else knows the project until it's listed.
Open a folder runs the same way (#638), so its `add -A` of a large folder
no longer holds the server for most of a second. The server's git work on
a repository waits in that repository's queue (by its real path,
case-folded), so two requests never run git in one repository at once; the
command line and the MCP tools are other processes, kept apart by git's
index lock. An Open a folder that fails leaves the folder as the user had
it: a project file it made a clip path absolute in is put back, a `.git` it
made is taken away, and nothing is listed. In a `.git` that was there, what
was staged and its settings are put back, and a copied project's threads,
moved aside for its new id, are moved back (#642), except a file the user
changed meanwhile, and what's staged once the open's version is saved. Threads
an open that stopped partway left aside are moved back by the next open. Two opens of folders one
inside the other, neither a project yet, run one after the other, the later
one after the earlier, so they make one project, never one inside the other.
Whether the folder had a `.git` is looked at before `git init`, and the
command line's open is outside the queue: if it versions the same folder at
that moment and the workspace's open then fails, its `.git` goes too.
What each version changed never changes, so it's read once per server:
the versions not read yet are read together, in one `git diff-tree` and
one `git cat-file`, not three runs or more for each (#584). A timeline
also says where things sit in the
picture (#387). A text has `y`, the height of its middle from 0 at the top
to 1 at the bottom. An overlay has `box`, the part of the picture it sits
in, when it has one, and `follows` when that box moves with something in
the picture. The video has `captionsY` when its captions are on. A text or
captions with no place of their own are at 0.7, the same default the
render uses. A still is one ffmpeg frame, cached by the
source file's path, size and time, with three made at once at most, and
drawn at the shape the render shows it: footage with non-square pixels is
stretched to its display shape (#570), and a see-through file lies over mid grey (#997); with
no ffmpeg the page shows none. A source outside the thread's folder (a
file attached to a message, say) has a still too, by an address the server
signs ([SECURITY_PRIVACY.md §6](./SECURITY_PRIVACY.md#the-workspace)). A change whose before and after are the
same frame of the same file, such as a text moved or reworded, an overlay's
box or a clip's framing, would show nothing in a frame of the source (#425).
A clip graded by hand is the exception to a source frame: its before and after are that frame through each grade, by the still route's `grade`, as the colour tab draws it (#568).
Other such changes' pictures are that moment of the composed video at each side's version
instead (#608): the route `frame?v=&file=&at=&w=` reads the version's project
file from git, cuts it down to what's on screen then, with what's laid over it
and no sound (`excerpt` in packages/timeline), and the engine renders that as a
draft in a temp folder, one at a time, unless the page asking has gone. It's 0.2
s of the clip, both clips in a transition, or the clip from its start for a
freeze or reverse in a mask, cut on the render's own frames and rate (#1183).
What's laid over it includes a text or overlay tied to an earlier clip that runs
on into this one (#635). With captions on, the engine's `captions` for the whole
version gives the lines on screen in that stretch, every word of each, and the
draft draws those in place of the few words said in the excerpt (#635); it hears
every clip's source, from the word cache when it's there. When that call fails
there's no picture, since the excerpt's words alone would be the wrong caption,
and it's asked for again the next time, even one that ran out of time: the words
heard by then are kept. The footage isn't versioned: a frame is drawn from the
files on disk now, and when the clip's file changed after the version was
saved Review's rows and the keep dialog say "Footage changed since
this version" beside its pictures (`footageChanged`). What's laid over the
clip keeps its layer order, and one left with nothing once rounded to the
millisecond is dropped. The JPEG is kept with the stills, under the version, the
moment and the size and time of each file it draws from (footage, overlay,
look, and with captions on every clip's, as a line at a transition or a J or L
cut holds another clip's words), so a file replaced at the same path gets a new frame. It's a
draft, so it needs no yes to the video's graphics (#964). Three are made at once, apart from the plain stills' three, so a slow one doesn't hold up the others. Each side says when its picture is being made; when one can't be
made, the row says so and keeps the change's words. One whose render took over two minutes isn't tried again until its version or a file it draws from changes, or the workspace starts again (#1196). A change to a sound, or one in a project's first version, has none.
A row asks for one only once it's opened; its small pictures never do. A still asked for past a file's last frame, as a trimmed end of footage with few frames a second is, is of the last frame, kept under its own time so asking again runs no ffmpeg (#608). A render made before its
video's project file, or a file that plays (footage, a picture, a LUT, one of the library's that a grade names (#1219) too, an overlay page
and what it shows), last changed says `stale`, and the page labels it
"from before the last change" (#403, #1113); a video emptied of clips shows that
there's nothing to preview in place of the old picture. Going back
restores a version in the thread as a new version, and starts a draft of
the video it restored, or whose files it did, when that video has clips. Keeping saves the project folder's own work, then
makes the thread's edit the project's as a version titled `Kept: <thread>`,
so the project's edit before it can be gone back to. It replaces only the
videos the thread's own versions changed since its last keep, each folder in `videos/` whole and
everything outside them as one more, and leaves every other video as the
project has it, so two threads can each make a video and both be kept, in
either order (#987). Each keep notes the thread's version, the videos the
project then has from it, and the size and time of each clip they play that no version holds, in
`mockingbird-kept.json`, in the thread's git folder (#1048). A clip rendered again under its name
since is a change to each video that plays it, and a row in What changed. When the edit named a
clip the project hadn't got as the thread started, and it has one by now, that row
says it takes its place (#1168). With
nothing changed since, keeping again gives those videos; with no note, or one that
isn't the thread's, it goes by everything the thread changed since it started. A video kept
before that the project has another edit of now is in `left`, or in `gone` when it has none, and
Review says so. A page or
picture of another video that a kept one plays comes with it; if the project
has a different one by that name, keeping is refused, unless only a page no video plays loads it. `against`, `replaces`, `current` and `inVideo` go by those
videos too. With several to take, the dialog names each, and one left out (`leave`, #1186) is
offered again at each keep: the thread isn't current meanwhile. A video both sides changed is still replaced whole, and
`replaces` warns of it. A source the thread hasn't got stays in the project,
and `against`, `current` and whether there's anything to keep don't count it (#988). A look
approved by its whole path is stored from the project file's folder, as footage
is, so it's found once the thread is gone (#865). A thread with nothing of its own can't keep (a 409); `replaces`
names a newer project version it would replace, with what changes (none said while the thread has unsaved work), and `current` says the thread's
edit is the project's with no unsaved work there (#421). `against` is what
keeping would change, from the project's latest version to the thread's, said
by the same `changes()` call as `replaces` and cached the same way (from the project's latest version, so unsaved work in the project folder isn't in it, and none is said while the thread has unsaved work, which `pending` says while the agent works); each change
of it and of a version carries its `kind` (added, removed or changed) for
Review's marks (#666), a file added or removed by its status, and its pictures
are marked stale against the time the project's version was saved (#686). `inVideo` is the thread's version the video is now, badged "In the video"; the newest is "Latest" (#441). A render is `board` (a look board) or `final` (a full render); the engine's look question names its look's file stem, unshown, so the card shows that look's board (#420). While the agent is
working both are refused with a 409 and a sentence saying to wait, and the
user asks again once it's done. Keeping also copies into the project folder
any file the thread made that its edit plays and no version holds, such as
a motion clip. A name the project has already, with other bytes, isn't
replaced: the thread's file gets its own name with 8 hex of its hash
(`title-motion-1-1a2b3c4d.mp4`) and the kept edit plays that, with any
words fixed in it, so older versions still play the file they had (#572).
The same bytes reuse the project's file. If the hash name already holds other
bytes, the keep is refused and nothing changes. A keep that fails takes away
what it copied. A keep never leaves out a change without saying so (#865): when a file the
thread changed is behind a linked folder on either side, or is a source a
version can't hold, or would go over one, it's refused before anything
changes. So is a file the edit plays that isn't in the thread itself (a link),
and one a page names that is hidden or named by its whole path. So is one a page
shows that the project hasn't got, where its folder there is a link: a version
can't hold a file behind one, so going back could never bring it.
A picture a page shows is kept as the edit is, since versions hold it, and no
page is changed (#867). One the thread left as it was given stays the
project's when the user has put a newer one there since, and the title says
so: `Kept: Intro, with the project's newer "logo.png"`. When both changed it,
the thread's is kept and the project's is in the version before. A file no
version can hold, over 5 MB say, is copied when the project hasn't got it. If the
project has a different one by that name, keeping is refused until the
thread's has another name, also when that's all the thread changed. A page the edit
doesn't play, but may play a video drawn from, brings its files the same way: one with a clip
named after it (`title-motion-1.mp4`), or one the thread added or changed (#1095). What can't come,
and a source over 5 MB, never stops a keep: `GET /api/threads/:id/stays?for=keep` or `delete` lists
it, the biggest five and how many more, and the Keep and Delete dialogs show that before the user
says yes (#1070). A delete copies nothing, so its list has the big files a keep would bring too. `refused` says which and what to do, in place of `canKeep`, and the
route's 409 says the same.
The agent is told to make every change in the project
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

The user can change the video by hand too: on its timeline (#384), in the
picture (#387) and in a text's place, size and font (#461). What a change
by hand may do, what's refused and how its draft follows are in
[WORKSPACE_HAND.md](./WORKSPACE_HAND.md).

What's kept and what's cleared (#426). Full renders are the user's and are
never removed. When a draft finishes, the older drafts of its video go with
their captions, unless the agent's turn runs there; the agent's own go the
next time the page lists the video while nothing runs there. Settling a
thread removes its drafts and keeps its full renders, so it shows no preview
until a new one is made. Only files `render` named as drafts, finished and
in the thread's folder, are ever removed; `render`, `motion` and
`screen_normalize` refuse to give anything else such a name.

When something is missing or damaged (#415, #428). `State` marks a project
whose folder can't be found as `missing`, and its library, keeping, going
back and a new thread answer with a sentence that says so rather than git's
words. A new thread refused this way sends every open page the state, so
the list shows the project as missing without a reload.
A thread whose own folder is gone says that too, and its video says `missing`, so the page says the thread's files can't be found rather than that it has no versions and nothing on its timeline (#568). When it's the project's folder that's gone, the video says `away`: Review says the versions are in that folder instead of showing none, and Render is refused with the same sentence (#950).
A clip, picture or sound whose file can't be found has its name in `Bar.missing` (#909). The timeline marks its bars and names each file once in one line, a failed render names them too (`gone` on its message), and the still route answers 410, which the Colour tab shows. A name is all that's said, never a path. The page asks for the video again when its window gets the focus, so a file moved or put back in the Finder shows without a reload. A grade's LUT that isn't in the library is in `Timeline.lutsGone` and is named the same way, by a failed render and by the Colour tab (the still route's 422), until it's back or the grade is changed (#1191). `Timeline.luts` marks each of the others by its file's size and time, so the Colour tab fetches its still and its live view's LUT again when the one it shows is replaced (#1224). A missing `ffmpeg` or `ffprobe` is said as that, with `mockingbird setup`. `ThreadVideo` names the
videos whose project file can't be read (`damaged`), and the timeline says
the file is damaged and that a version from before can be gone back to. For
one with a field it doesn't know (`newer`), it says a newer mockingbird may
have made the video and to update this one, and doesn't advise going back;
a change by hand says the same (#1160).
It says `unsaved` when the thread holds changes no version has, such as a
version that couldn't be saved, and the newest version can then be gone
back to as well. A git lock a stopped save left is removed by a later save,
once it's 10 seconds old and no git is running (#454). The server takes
control characters out of titles and names, and notes can't hold them. A model has to be one the agent lists, when it lists any, and
a request whose body isn't a JSON object is refused in words.

Each project has a library (#392), opened from the project in the list.
How it's listed, brought in, served, removed and renamed is in
[WORKSPACE_LIBRARY.md](./WORKSPACE_LIBRARY.md).

## 5. Agents

The drivers, what each agent is given, its usage and its questions are in
[WORKSPACE_AGENTS.md](./WORKSPACE_AGENTS.md).

## 6. Running it

```sh
mockingbird workspace            # serves the workspace and prints its link
cd apps/desktop && bun install && bun run start    # the desktop window
```

`mockingbird workspace` listens on `127.0.0.1`, on any free port or `--port`'s,
until Ctrl+C or its terminal window is closed (`nohup` keeps it running then). The
link it prints carries the token. `--json` prints `{"url","port","token"}` as one
line and stops when its standard input closes: that's how the desktop app runs it.
The page is built the first time it's asked for, and again at a start
that finds its source newer than the build, as after taking new code
(`bun run build:web` builds it by hand).

The desktop app (`apps/desktop`) is its own package, outside the engine's
workspace, so installing the engine never downloads Electron. `bun run dist`
there packs it with electron-builder: a dmg on macOS, an installer on Windows
and an AppImage on Linux, none signed or notarized and none published (the Mac
app gets an ad-hoc signature, because Apple Silicon won't open one whose
signature the packing broke). CI builds all three, installs each and starts the
installed app, and keeps the installers for three days. On Ubuntu 24.04 and
later the AppImage needs [two steps first](../apps/desktop/README.md#the-appimage-on-ubuntu-2404-and-later). The packed app still finds the
engine through a checkout, as in development; finding an installed one is a
later piece.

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
