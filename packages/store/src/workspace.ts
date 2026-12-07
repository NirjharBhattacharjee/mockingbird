import { type Migration, openDb } from "./db.ts";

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

export type Workspace = {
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
    close: () => db.close(),
  };
}
