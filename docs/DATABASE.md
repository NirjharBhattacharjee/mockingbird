# mockingbird — database schema

> **Owner:** bhattacharjeenirjhar26@gmail.com
> **Last updated:** 2026-11-03 (dictation tables dropped, #135)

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
`mockingbird uninstall` offers to copy the dictionary out, then deletes
`~/.mockingbird`.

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

| # | Step |
|---|---|
| 1 | `project` (#372) |
