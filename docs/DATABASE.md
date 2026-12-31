# mockingbird — database schema

> **Owner:** bhattacharjeenirjhar26@gmail.com
> **Last updated:** 2026-12-31 (`colour_note`)

`~/.mockingbird/data.db` is one SQLite file opened with `bun:sqlite`
(`packages/store`). It holds the user's dictionary, the choices they made
with a command, and what they've said about colour. Video, renders and models are files, not rows. If the code
and this file disagree, this file is wrong and gets fixed in the same PR.

The dictation-era schema (utterances, learned corrections, calibration takes)
is in git: `git show v0.3.2:docs/DATABASE.md`.

## 1. Design goals for this schema

- **Any mockingbird process may write.** There's no daemon any more. A
  `mockingbird dictionary add` and an MCP server's `dictionary_add` can run
  at once; WAL mode and a 5-second busy timeout serialise them. `apps/cli`
  (Go) never opens `data.db`; it runs the engine's commands.
- **Three tables.** `dictionary`, `settings` and `colour_note`. A new table
  needs a tool or a command that reads it.
- **Natural keys.** `dictionary.term`, `settings.key`. A colour note is a
  sentence, so it has a number to be forgotten by.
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
| `asr_model.<language>` | `mockingbird models use <file> --language <code>` | the same, for that language alone |

Rows from dictation (`llm_model`, `vad_threshold`) may still be in an old
`data.db`. Nothing reads them.

## 4. `colour_note`

What the user says about colour that stays true in another video, and grades
they liked. Every note is for every video.

```sql
CREATE TABLE IF NOT EXISTS colour_note (
  id          INTEGER PRIMARY KEY AUTOINCREMENT, -- what `remove` takes; a number is never used again
  said        TEXT NOT NULL,     -- the user's words, one line, 1 to 160 characters
  grade       TEXT,              -- a liked grade in the engine's words, 160 bytes at most; NULL: a fact
  video       TEXT,              -- a liked grade's project folder's name, 60 characters at most: to read, never looked up
  confirmed   INTEGER NOT NULL,  -- 1: the user said yes in mockingbird's question, or typed it in a terminal
  created_at  INTEGER NOT NULL   -- ms since the epoch; renewed when the same words are kept again
);
```

- The same words again, but for case, spacing, joiners and a full stop at the
  end, renew the row's date and grade. For a liked grade the video has to be the
  same too.
  `confirmed` never goes back to 0, and a grade the user said yes to never
  changes on an agent's word: that row stays as it is, date too.
- At most 12 facts. The next is refused with the list, so the user says which
  goes. The count and the insert are one transaction. Liked grades have no cap.
- `grade` is what the user chose and can choose again: the film and its
  strength, or `by hand`; grain, halation, bloom and diffusion; a look or a LUT
  by name, and its mix. Exposure, the cast, `input`, the light, `relight`, the
  vignette and every measured number are left out, since they're true of one
  picture.

Written by `color_notes`, `mockingbird color-notes` and the workspace's list of
notes (from its Colour tab), where the user says yes to one or forgets it. Read
by those, and by
`color_read` and `color_grade` ([MCP.md](./MCP.md#colour-notes)), which make no
`data.db` when there's none and write no row.

## 5. Migrations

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
| 6 | `colour_note`. v0.3.2 and earlier set `user_version` back to 4 when they open the file, so steps 5 and 6 can run again, and both are safe to. |

`MIGRATIONS` runs through `openDb` (`packages/store/src/db.ts`), which
`workspace.db` uses too.

## 6. Retention

Nothing expires. `mockingbird dictionary remove` deletes a word;
`color_notes` and `mockingbird color-notes remove` a colour note.
`mockingbird uninstall` copies the dictionary and the notes out unless told not
to, then deletes `data.db`. If the copy fails, it deletes nothing. `workspace.db` holds
the conversations, so it stays unless the user says to delete their work, or
it holds no conversation and no project.

## 7. `workspace.db`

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
Deleting `workspace.db` loses the project list, every conversation, the usage
counts and the page's settings. Files attached to messages can go too: when it
starts, the workspace's server removes from `uploads/` each one that's over a
day old and that no conversation, listed project or thread folder names
(`sweepUploads` in `workspace/uploads.ts`). With the database gone, no
conversation names any and no project is listed, so add your projects back
before you start the workspace. A project's videos, footage, assets and
versions aren't rows: they're the files in its folder, so they stay, and
`mockingbird projects add <folder>` puts a project back. The folder keeps
the project's `id`, so adding a folder that was moved or renamed updates
its row's `dir`, and a copy of a folder that's still there gets a new `id`.
Adding the project's folder again, or a folder inside it, is that project.
A project leaves the list only when its folder is gone and the folder it was in
is still there with something in it besides hidden files, so never while its
drive is out (#1362). Its threads, their conversations and its settings go with
it.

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
  agent        TEXT NOT NULL,         -- the agent's id: claude, codex, gemini, opencode, scripted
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

- Deleting a thread removes its row and its items, not its rows in `usage`:
  what the agent used still counts, under "A deleted thread". When the
  project's folder can't be found, the moved project keeps that thread's
  versions.
- Text the agent is still writing is saved at most twice a second, so a crash
  loses at most half a second of it.
- When the server starts, a turn a crash left open is closed as stopped.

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

An agent reports its session's totals, so a row gets the new totals less
`thread.usage`, written in the same transaction
(`apps/daemon/src/workspace/usage.ts`). Usage is
reported, never used to limit anything
([PHILOSOPHY.md §3](./PHILOSOPHY.md#3-non-negotiables)).

The settings:

- `prefs`: the page's theme, font and layout.
- `picks`: the agent, model and effort picked last in each project, which a
  new thread starts with.
- `library-at:<project id>`: when each library file came in, by its path.
- `library-lengths:<project id>`: how long each clip and sound in the library
  plays, by its path, size and times, so a start doesn't read them all again
  (#943), under `lengths`, with `by`, the version of how they were read. A file that couldn't be read isn't there, and each listing keeps only
  the files it lists.
- `renders-copied:<project id>`: each finished video copied to the project's
  `renders/`, so one the user removes there isn't copied back.
- `renders-copied-since`: when that record began. An older video counts as
  copied.

```sql
CREATE TABLE setting (
  key    TEXT PRIMARY KEY,            -- prefs, picks, library-at:<project id>, library-lengths:<project id>, renders-copied:<project id>, renders-copied-since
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
