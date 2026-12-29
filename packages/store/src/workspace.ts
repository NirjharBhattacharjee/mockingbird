import { type Migration, openDb } from "./db.ts";
import { type SaidStore, saidStore } from "./said.ts";
import { type UsageStore, usageMigration, usageStore } from "./usage.ts";

/**
 * `workspace.db`: what the workspace knows that isn't in a project's own
 * folder (#372). It sits beside `data.db` and, unlike it, names folders on
 * this computer, so it isn't meant to be copied to another one.
 */
const MIGRATIONS: Migration[] = [
  `CREATE TABLE project (
     id           TEXT PRIMARY KEY,
     name         TEXT NOT NULL,
     dir          TEXT NOT NULL UNIQUE,
     created_at   INTEGER NOT NULL,
     opened_at    INTEGER NOT NULL,
     archived_at  INTEGER
   )`,
  // Threads and their conversations (#376). An item is the page's own JSON:
  // the store keeps it in order and doesn't read it.
  `CREATE TABLE thread (
     id           TEXT PRIMARY KEY,
     project_id   TEXT NOT NULL,
     name         TEXT NOT NULL,
     dir          TEXT NOT NULL,
     title        TEXT NOT NULL,
     agent        TEXT NOT NULL,
     model        TEXT,
     effort       TEXT,
     session      TEXT,
     usage        TEXT NOT NULL DEFAULT '{}',
     created_at   INTEGER NOT NULL,
     updated_at   INTEGER NOT NULL,
     archived_at  INTEGER
   );
   CREATE INDEX thread_project ON thread (project_id);
   CREATE TABLE item (
     thread_id  TEXT NOT NULL,
     id         TEXT NOT NULL,
     seq        INTEGER NOT NULL,
     json       TEXT NOT NULL,
     PRIMARY KEY (thread_id, id)
   )`,
  usageMigration,
  // The conversation the user opened last, which a new window opens on (#410).
  "ALTER TABLE thread ADD COLUMN opened_at INTEGER",
  // The page's saved settings, and each project's one side chat (#536).
  `CREATE TABLE setting (
     key    TEXT PRIMARY KEY,
     value  TEXT NOT NULL
   );
   ALTER TABLE thread ADD COLUMN side INTEGER NOT NULL DEFAULT 0;
   CREATE UNIQUE INDEX thread_side ON thread (project_id) WHERE side = 1`,
  "DROP INDEX IF EXISTS thread_side", // Any number of side chats in a project (#664).
];

export type WorkspaceProject = {
  id: string;
  name: string;
  /** The project's folder. */
  dir: string;
  createdAt: number;
  openedAt: number;
  archivedAt?: number;
};

export type WorkspaceThread = {
  id: string;
  projectId: string;
  /** Its name among the project's threads, which names its folder. */
  name: string;
  /** The thread's own copy of the edit. */
  dir: string;
  title: string;
  agent: string;
  model?: string;
  effort?: string;
  /** The agent's session id, to carry the conversation on after a restart. */
  session?: string;
  /** The totals the agent's session last reported, by model: what the next ones are measured from. */
  usage: Record<string, unknown>;
  createdAt: number;
  /** When the conversation last moved: a message sent or a turn over. */
  updatedAt: number;
  /** When the user last opened it in a window. */
  openedAt?: number;
  archivedAt?: number;
  /** One of the project's side chats, beside its threads. */
  side?: true;
};

/** What can change about a thread. null clears a field. */
export type ThreadChange = {
  title?: string;
  agent?: string;
  model?: string | null;
  effort?: string | null;
  session?: string | null;
  usage?: Record<string, unknown>;
  archived?: boolean;
};

type Parts = UsageStore & SaidStore;

export type Workspace = Parts & {
  /** Every project, the one opened last first. Archived ones only with `all`. */
  projects(all?: boolean): WorkspaceProject[];
  /** A project by its id or its folder. */
  project(idOrDir: string): WorkspaceProject | undefined;
  /** Adds a project; a folder that's already one comes back as it is. */
  addProject(p: { id: string; name: string; dir: string }): WorkspaceProject;
  /** Records that a project's folder is somewhere else now. */
  moveProject(id: string, dir: string): WorkspaceProject;
  /** Marks a project as just opened, so it lists first. */
  openProject(id: string): void;
  /** Archives a project, or brings it back. Its folder is never touched. */
  archiveProject(id: string, archived: boolean): void;
  renameProject(id: string, name: string): void;
  /** Takes a project off the list, with the settings kept under its id. Its threads are deleted first, by `deleteThread`. */
  deleteProject(id: string): void;
  /** A project's threads, or every thread, the one that moved last first. */
  threads(projectId?: string): WorkspaceThread[];
  thread(id: string): WorkspaceThread | undefined;
  addThread(t: {
    id: string;
    projectId: string;
    name: string;
    dir: string;
    title: string;
    agent: string;
    model?: string;
    effort?: string;
    side?: boolean;
  }): WorkspaceThread;
  changeThread(id: string, c: ThreadChange): void;
  /** Deletes a thread and its conversation. What its agent used stays in the usage totals. */
  deleteThread(id: string): void;
  /** Marks the conversation as just moved, so the thread lists first. */
  touchThread(id: string): void;
  /** Marks the conversation as the one the user opened last. */
  openThread(id: string): void;
  /** A thread's items, in the order they were first added. */
  items(threadId: string): { id: string }[];
  /** Adds an item, or replaces the one with its id where it stands. */
  putItem<T extends { id: string }>(threadId: string, item: T): void;
  /** A saved setting, as the JSON it was saved as. */
  setting(key: string): string | undefined;
  setSetting(key: string, value: string): void;
  close(): void;
};

type Row = {
  id: string;
  name: string;
  dir: string;
  created_at: number;
  opened_at: number;
  archived_at: number | null;
};

const fromRow = (r: Row): WorkspaceProject => ({
  id: r.id,
  name: r.name,
  dir: r.dir,
  createdAt: r.created_at,
  openedAt: r.opened_at,
  ...(r.archived_at !== null && { archivedAt: r.archived_at }),
});

type ThreadRow = {
  id: string;
  project_id: string;
  name: string;
  dir: string;
  title: string;
  agent: string;
  model: string | null;
  effort: string | null;
  session: string | null;
  usage: string;
  created_at: number;
  updated_at: number;
  opened_at: number | null;
  archived_at: number | null;
  side: number;
};

const fromThreadRow = (r: ThreadRow): WorkspaceThread => ({
  id: r.id,
  projectId: r.project_id,
  name: r.name,
  dir: r.dir,
  title: r.title,
  agent: r.agent,
  ...(r.model !== null && { model: r.model }),
  ...(r.effort !== null && { effort: r.effort }),
  ...(r.session !== null && { session: r.session }),
  usage: JSON.parse(r.usage),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ...(r.opened_at !== null && { openedAt: r.opened_at }),
  ...(r.archived_at !== null && { archivedAt: r.archived_at }),
  ...(r.side === 1 && { side: true as const }),
});

/** Opens `workspace.db`, creating it and bringing its schema up to date. */
export function openWorkspace(path: string): Workspace {
  const db = openDb(path, MIGRATIONS);
  const project = (idOrDir: string) => {
    const row = db
      .query<Row, [string]>("SELECT * FROM project WHERE id = ?1 OR dir = ?1")
      .get(idOrDir);
    return row ? fromRow(row) : undefined;
  };
  return {
    ...usageStore(db),
    ...saidStore(db),
    projects: (all = false) =>
      db
        .query<Row, []>(
          `SELECT * FROM project ${all ? "" : "WHERE archived_at IS NULL"} ORDER BY opened_at DESC, rowid DESC`,
        )
        .all()
        .map(fromRow),
    project,
    addProject: ({ id, name, dir }) => {
      const now = Date.now();
      db.run(
        `INSERT INTO project (id, name, dir, created_at, opened_at) VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT (dir) DO NOTHING`,
        [id, name, dir, now],
      );
      const added = project(dir);
      if (!added) throw new Error(`Couldn't add the project in ${dir}.`);
      return added;
    },
    moveProject: (id, dir) => {
      db.run("UPDATE project SET dir = ?2 WHERE id = ?1", [id, dir]);
      const moved = project(id);
      if (!moved) throw new Error(`No project ${id}.`);
      return moved;
    },
    openProject: (id) => {
      // Later than every other, even within one millisecond, so it lists first.
      db.run(
        "UPDATE project SET opened_at = MAX(?2, (SELECT MAX(opened_at) FROM project) + 1) WHERE id = ?1",
        [id, Date.now()],
      );
    },
    archiveProject: (id, archived) => {
      db.run("UPDATE project SET archived_at = ?2 WHERE id = ?1", [
        id,
        archived ? Date.now() : null,
      ]);
    },
    renameProject: (id, name) => {
      db.run("UPDATE project SET name = ?2 WHERE id = ?1", [id, name]);
    },
    deleteProject: (id) => {
      db.transaction(() => {
        db.run("DELETE FROM setting WHERE substr(key, -length(?1)) = ?1", [`:${id}`]);
        db.run("DELETE FROM project WHERE id = ?", [id]);
      })();
    },
    threads: (projectId) =>
      db
        .query<ThreadRow, [string | null]>(
          "SELECT * FROM thread WHERE ?1 IS NULL OR project_id = ?1 ORDER BY updated_at DESC, rowid DESC",
        )
        .all(projectId ?? null)
        .map(fromThreadRow),
    thread: (id) => {
      const row = db.query<ThreadRow, [string]>("SELECT * FROM thread WHERE id = ?").get(id);
      return row ? fromThreadRow(row) : undefined;
    },
    addThread: (t) => {
      const now = Date.now();
      db.run(
        `INSERT INTO thread (id, project_id, name, dir, title, agent, model, effort, created_at, updated_at, side)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10)`,
        [
          t.id,
          t.projectId,
          t.name,
          t.dir,
          t.title,
          t.agent,
          t.model ?? null,
          t.effort ?? null,
          now,
          t.side ? 1 : 0,
        ],
      );
      const row = db.query<ThreadRow, [string]>("SELECT * FROM thread WHERE id = ?").get(t.id);
      if (!row) throw new Error(`Couldn't add the thread ${t.id}.`);
      return fromThreadRow(row);
    },
    changeThread: (id, c) => {
      const set: Record<string, string | number | null> = {};
      for (const k of ["title", "agent", "model", "effort", "session"] as const) {
        if (c[k] !== undefined) set[k] = c[k];
      }
      if (c.usage) set.usage = JSON.stringify(c.usage);
      if (c.archived !== undefined) set.archived_at = c.archived ? Date.now() : null;
      const keys = Object.keys(set);
      if (!keys.length) return;
      // The column names are the fixed ones above, never the caller's.
      db.run(`UPDATE thread SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, [
        ...Object.values(set),
        id,
      ]);
    },
    deleteThread: (id) => {
      db.transaction(() => {
        db.run("DELETE FROM item WHERE thread_id = ?", [id]);
        db.run("DELETE FROM thread WHERE id = ?", [id]);
      })();
    },
    touchThread: (id) => {
      db.run(
        "UPDATE thread SET updated_at = MAX(?2, (SELECT MAX(updated_at) FROM thread) + 1) WHERE id = ?1",
        [id, Date.now()],
      );
    },
    openThread: (id) => {
      db.run(
        "UPDATE thread SET opened_at = MAX(?2, COALESCE((SELECT MAX(opened_at) FROM thread), 0) + 1) WHERE id = ?1",
        [id, Date.now()],
      );
    },
    items: (threadId) =>
      db
        .query<{ json: string }, [string]>("SELECT json FROM item WHERE thread_id = ? ORDER BY seq")
        .all(threadId)
        .map((r) => JSON.parse(r.json)),
    putItem: (threadId, item) => {
      db.run(
        `INSERT INTO item (thread_id, id, seq, json)
         VALUES (?1, ?2, (SELECT COALESCE(MAX(seq), 0) + 1 FROM item WHERE thread_id = ?1), ?3)
         ON CONFLICT (thread_id, id) DO UPDATE SET json = excluded.json`,
        [threadId, item.id, JSON.stringify(item)],
      );
    },
    setting: (key) =>
      db.query<{ value: string }, [string]>("SELECT value FROM setting WHERE key = ?").get(key)
        ?.value,
    setSetting: (key, value) => {
      db.run(
        "INSERT INTO setting (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
        [key, value],
      );
    },
    close: () => db.close(),
  };
}
