# mockingbird — database schema

> **Owner:** bhattacharjeenirjhar26@gmail.com
> **Last updated:** 2026-12-10 (`thread.opened_at` and deleting a thread, #410)

`~/.mockingbird/data.db` is one SQLite file opened with `bun:sqlite`
(`packages/store`). It holds the user's dictionary and the choices they made
with a command. Video, renders and models are files, not rows. If the code
and this file disagree, this file is wrong and gets fixed in the same PR.

The dictation-era schema (utterances, learned corrections, calibration takes)
is in git: `git show v0.3.2:docs/DATABASE.md`.

## 1. Design goals for this schema

- **Any mockingbird process may write.** There's no daemon any more. A
  `mockingbird dictionary add` and an MCP server's `dictionary_add` can run
  at once; WAL mode and a 5-second busy timeout serialise them. `apps/cli`
  (Go) never opens `data.db`; it runs the engine's commands.
- **Two tables.** `dictionary` and `settings`. A new table needs a tool or a
  command that reads it.
- **Natural keys.** `dictionary.term`, `settings.key`.
- **Self-contained values.** Nothing in a row points at a path on this
  machine except a model file name, so `data.db` can be copied between
  machines.

## 2. `dictionary`

Words transcription should spell a particular way.

```sql
CREATE TABLE dictionary (
  term        TEXT PRIMARY KEY COLLATE NOCASE,  -- how to write it
  heard       TEXT,                             -- what Whisper writes instead, if it's always the same
  hint        TEXT,                             -- a note for whoever reads the list ("a person")
  created_at  INTEGER NOT NULL,                 -- ms since the epoch
  updated_at  INTEGER NOT NULL
);
```

Adding a term that's already there (in any case) updates it, keeping a
`heard` or `hint` the new entry leaves out. Listed alphabetically.

`heard` is replaced only as a whole word in any script: no letter, vowel sign
or digit may touch it. Matching by sound reads Latin letters alone, so a term
in another script is compared by its letters, and transcripts match by sound
only in English, so the letter comparison doesn't run on a Bangla transcript
yet: a name there is fixed only through a `heard` entry.

## 3. `settings`

```sql
CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
```

| Key | Written by | Value |
|---|---|---|
| `asr_model` | `mockingbird models use <file>` | a Whisper file name in `models/`; deleted by `--default` |

Rows from dictation (`llm_model`, `vad_threshold`) may still be in an old
`data.db`. Nothing reads them.

## 4. Migrations

`PRAGMA user_version` counts the steps in `MIGRATIONS`
(`packages/store/src/index.ts`) that have run; opening `data.db` runs the
rest in one immediate transaction, so two processes opening it at once can't
both migrate. Steps are appended, never edited.

| # | Step |
|---|---|
| 1 | `dictionary` |
| 2 | `correction`, `dictionary.learned` (dictation learning, #62) |
| 3 | `settings` |
| 4 | `calibration` (#106) |
| 5 | drops `correction`, `calibration`, `dictionary.learned` and `dictionary.uses` (#135). Learned words stay as ordinary ones. |

`MIGRATIONS` runs through `openDb` (`packages/store/src/db.ts`), which
`workspace.db` uses too.

## 5. Retention

Nothing expires. `mockingbird dictionary remove` deletes a word;
`mockingbird uninstall` copies the dictionary out unless told not to, then
deletes `data.db`. If the copy fails, it deletes nothing. `workspace.db` holds
the conversations, so it stays unless the user says to delete their work, or
it holds no conversation and no project.

## 6. `workspace.db`

A second file beside `data.db`, opened by `openWorkspace`
(`packages/store/src/workspace.ts`), for what the workspace
([WORKSPACE.md](./WORKSPACE.md)) knows that isn't in a project's own folder.
It's separate because its rows name folders on this computer, which
`data.db`'s never do ([§1](#1-design-goals-for-this-schema)), so `data.db`
can still be copied between machines and `workspace.db` isn't meant to be.
Any engine process may write it, the same way. `apps/cli`, `apps/web` and
`apps/desktop` never open it.

```sql
CREATE TABLE project (
  id           TEXT PRIMARY KEY,      -- the id the project folder was given when it was versioned
  name         TEXT NOT NULL,
  dir          TEXT NOT NULL UNIQUE,  -- the project's folder
  created_at   INTEGER NOT NULL,      -- ms since the epoch
  opened_at    INTEGER NOT NULL,      -- the last one opened lists first
  archived_at  INTEGER                -- set when archived; the folder is never touched
);
```

Read and written by `mockingbird projects` (`apps/daemon/src/workspace/`).
A project's videos, footage, assets and versions aren't rows: they're the
files in its folder, so deleting `workspace.db` loses only the list, and
`mockingbird projects add <folder>` puts a project back. The folder keeps
the project's `id`, so adding a folder that was moved or renamed updates
its row's `dir`, and a copy of a folder that's still there gets a new `id`.
Adding the project's folder again, or a folder inside it, is that project.

Threads and their conversations are rows too, written by the workspace's
server (`mockingbird workspace`, `apps/daemon/src/workspace/server.ts`).
Each conversation is a thread; nobody talks to an agent in the project
folder itself.

```sql
CREATE TABLE thread (
  id           TEXT PRIMARY KEY,      -- t-<8 hex>, also its name
  project_id   TEXT NOT NULL,         -- project.id
  name         TEXT NOT NULL,         -- the thread's name among the project's, which names its folder
  dir          TEXT NOT NULL,         -- its copy of the edit, ~/.mockingbird/threads/<project>/<name>
  title        TEXT NOT NULL,         -- "New thread <n>", then the first message's first 60 characters
  agent        TEXT NOT NULL,         -- the agent's id: claude, scripted
  model        TEXT,                  -- unset: the agent's own default
  effort       TEXT,                  -- low, medium, high, xhigh or max; unset: the agent's default
  session      TEXT,                  -- the agent's session id, to carry the conversation on after a restart
  usage        TEXT NOT NULL DEFAULT '{}', -- JSON: the totals the agent's session last reported, by model
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,      -- a message sent or a turn over; the list puts the latest first
  archived_at  INTEGER,               -- settled; its folder stays
  opened_at    INTEGER,               -- the user opened it in a window (not a page reconnecting); a new window opens the latest
  side         INTEGER NOT NULL DEFAULT 0 -- 1: one of the project's side chats
);
CREATE INDEX thread_project ON thread (project_id);

CREATE TABLE item (
  thread_id  TEXT NOT NULL,
  id         TEXT NOT NULL,           -- unique in the thread: 3/user, 3:<agent's id>, 3/end for turn 3
  seq        INTEGER NOT NULL,        -- the order it was first added in
  json       TEXT NOT NULL,           -- the Item from packages/wire, as the page gets it
  PRIMARY KEY (thread_id, id)
);
```

Deleting a thread removes its row and its items, after its folder and its
versions are gone. When the project's folder can't be found, the thread's
own folder under `~/.mockingbird/threads` still goes, and the moved
project keeps that thread's versions. A thread with nothing left on
disk is deleted all the same, and a delete cut short (a locked branch)
finishes on the next try. Its rows in `usage` stay: what the agent used still
counts, under "A deleted thread".

A project has any number of side chats (#536, #664): each a thread like any
other, with its own copy of the edit and its own agent session, made each
time the page asks for one and named by its first message. None is ever
what a new window opens, so watching one doesn't set its `opened_at`.

The sweep of uploads at the server's start (#588) asks whether any item or
setting names an upload's folder with `mentions`, a case-blind `instr`,
never `LIKE`, so the text is never a pattern.

An item is replaced where it stands when it changes (a tool finishing, a
question answered). Text the agent is still writing is saved at most twice
a second and when its run of text ends, so a crash loses at most half a
second of it. Whether a turn is running, or a question waiting, isn't
stored: it's whatever the running server is doing. When the server starts,
a turn a crash left without its `end` item gets one with reason `stopped`,
and a question nobody answered is answered no.

What the agents used is a row per local day, thread, agent and model
(#394):

```sql
CREATE TABLE usage (
  day            TEXT NOT NULL,       -- the computer's local day it was used on, 2026-12-08
  thread_id      TEXT NOT NULL,       -- thread.id
  project_id     TEXT NOT NULL,       -- project.id
  agent          TEXT NOT NULL,       -- the agent's id
  model          TEXT NOT NULL,       -- the model's name as the agent gave it
  input_tokens   INTEGER NOT NULL DEFAULT 0,
  output_tokens  INTEGER NOT NULL DEFAULT 0,
  cached_tokens  INTEGER NOT NULL DEFAULT 0, -- read again from a cache
  cost_usd       REAL,                -- unset: the agent gave no cost
  PRIMARY KEY (day, thread_id, agent, model)
);
```

An agent reports its session's totals, not what a turn used. `thread.usage`
keeps the last totals, and what a row gets is the new totals less those
([WORKSPACE_AGENTS.md](./WORKSPACE_AGENTS.md#what-the-agents-used)). The row and
`thread.usage` are written in one transaction, so a crash between them
can't count anything twice. The day is worked out by the engine, not by
SQLite, so it's the same day the page shows. Usage is reported, never used
to limit anything ([PHILOSOPHY.md §3](./PHILOSOPHY.md#3-non-negotiables)).

The page's settings (theme, font, layout) are one row (#536), saved
through `PATCH /api/prefs`, which sets the names it's given on the row.
The desktop app starts the engine on a new port each launch and a page's
own storage is kept per port, so they live here.
`library-at:<project id>` holds when each of a project's library files came
in, by its path from the project's folder, so a rename keeps it (#570). A
file with no entry goes by when its entry last changed. `picks` holds the
agent, model and effort picked last in each project, which a new thread
starts with (#570). `renders-copied:<project id>` holds each finished video
copied to the project's `renders/`, by its thread and its name there, with its
size and time, so one the user takes out of `renders/` isn't copied back
(#960). `renders-copied-since` is when the workspace began to keep that: a
video finished before then was copied at the time, so it counts as copied.

```sql
CREATE TABLE setting (
  key    TEXT PRIMARY KEY,            -- prefs, picks, library-at:<project id>, renders-copied:<project id>, renders-copied-since
  value  TEXT NOT NULL                -- JSON object; prefs at most 16 KB, kept whole and never read by the engine
);
```

| # | Step |
|---|---|
| 1 | `project` (#372) |
| 2 | `thread` and `item` (#376) |
| 3 | `usage` (#394). Each thread's totals so far become rows on the local day the thread was last updated, under the agent it has now, since the day and agent they were used on were never stored. `thread.usage` stays, so the next totals count on from it. A thread whose `usage` can't be read is skipped. |
| 4 | `thread.opened_at` (#410), empty for every thread until it's next opened. |
| 5 | `setting` and `thread.side` (#536), with a unique index `thread_side` that allowed one side chat per project. No thread is a side chat yet, and nothing is saved. |
| 6 | Drops `thread_side` (#664), so a project can have any number of side chats. Every chat stays. An older mockingbird opening the file afterwards reuses the first side chat it finds; nothing is lost. |
