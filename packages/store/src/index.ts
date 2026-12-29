import { COLOUR_NOTES, colourNotes } from "./colour-notes.ts";
import { type Migration, openDb } from "./db.ts";
import type { DictionaryEntry } from "./dictionary.ts";

export {
  type ColourNote,
  type ColourWords,
  FACTS,
  type NewColourNote,
  sameNote,
} from "./colour-notes.ts";
export {
  applyCorrections,
  correctionsFor,
  correctNames,
  type DictionaryEntry,
  namesFor,
  parseDictionary,
  soundOf,
} from "./dictionary.ts";
export { localDay, totalsOf, type UsageRow, type Used } from "./usage.ts";
export {
  openWorkspace,
  type ThreadChange,
  type Workspace,
  type WorkspaceProject,
  type WorkspaceThread,
} from "./workspace.ts";

/** `data.db`'s schema, one step per release that changed it. Append, never edit. */
const MIGRATIONS: Migration[] = [
  `CREATE TABLE dictionary (
     term        TEXT PRIMARY KEY COLLATE NOCASE,
     heard       TEXT,
     hint        TEXT,
     uses        INTEGER NOT NULL DEFAULT 0,
     created_at  INTEGER NOT NULL,
     updated_at  INTEGER NOT NULL
   )`,
  // Learning from the user's corrections (#62): the word pairs, counted, and
  // which dictionary words came from them, so they can all be forgotten.
  `CREATE TABLE correction (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     from_text   TEXT NOT NULL,
     to_text     TEXT NOT NULL,
     count       INTEGER NOT NULL DEFAULT 1,
     created_at  INTEGER NOT NULL,
     updated_at  INTEGER NOT NULL,
     UNIQUE (from_text, to_text)
   );
   ALTER TABLE dictionary ADD COLUMN learned INTEGER NOT NULL DEFAULT 0`,
  // Choices the user makes with a command, like the cleanup model (#51).
  `CREATE TABLE settings (
     key    TEXT PRIMARY KEY,
     value  TEXT NOT NULL
   )`,
  // Voice calibration (#106): each sentence the user read, what the model
  // heard, and how many words it got wrong. The audio is a file per take.
  `CREATE TABLE calibration (
     run         INTEGER NOT NULL,
     sentence    INTEGER NOT NULL,
     text        TEXT NOT NULL,
     heard       TEXT NOT NULL,
     edits       INTEGER NOT NULL,
     words       INTEGER NOT NULL,
     model       TEXT NOT NULL,
     created_at  INTEGER NOT NULL,
     PRIMARY KEY (run, sentence)
   )`,
  // Dictation is gone (#135): learning, use counts and calibration with it.
  // Safe to run twice: v0.3.2 and earlier set user_version back to 4 when
  // they open data.db, so this runs again after one of them has.
  (db) => {
    db.run("DROP TABLE IF EXISTS correction");
    db.run("DROP TABLE IF EXISTS calibration");
    const columns = db
      .query<{ name: string }, []>("SELECT name FROM pragma_table_info('dictionary')")
      .all();
    for (const column of ["learned", "uses"]) {
      if (columns.some((c) => c.name === column))
        db.run(`ALTER TABLE dictionary DROP COLUMN ${column}`);
    }
  },
  COLOUR_NOTES,
];

export type Store = {
  /** Every term, alphabetically. */
  dictionary(): DictionaryEntry[];
  /** Adds terms, or updates the ones already there; a missing heard or hint keeps the old one. */
  addTerms(entries: DictionaryEntry[]): void;
  /** Whether there was such a term. Case doesn't matter. */
  removeTerm(term: string): boolean;
  /** A setting, or undefined if it was never set. */
  setting(key: string): string | undefined;
  /** Sets a setting; undefined deletes it, so the default applies again. */
  setSetting(key: string, value: string | undefined): void;
  close(): void;
} & ReturnType<typeof colourNotes>;

/**
 * Opens `data.db`, creating it and bringing its schema up to date. Every
 * mockingbird process opens it this way; WAL and the busy timeout let a
 * command and an MCP server write at once.
 */
export function openStore(path: string): Store {
  const db = openDb(path, MIGRATIONS);

  const upsert = db.query(
    `INSERT INTO dictionary (term, heard, hint, created_at, updated_at)
     VALUES ($term, $heard, $hint, $now, $now)
     ON CONFLICT (term) DO UPDATE SET
       term = excluded.term,
       heard = coalesce(excluded.heard, heard),
       hint = coalesce(excluded.hint, hint),
       updated_at = excluded.updated_at`,
  );

  return {
    ...colourNotes(db),
    dictionary: () =>
      db
        .query<{ term: string; heard: string | null; hint: string | null }, []>(
          "SELECT term, heard, hint FROM dictionary ORDER BY term",
        )
        .all()
        .map(({ term, heard, hint }) => ({ term, ...(heard && { heard }), ...(hint && { hint }) })),
    addTerms: db.transaction((entries: DictionaryEntry[]) => {
      const now = Date.now();
      for (const { term, heard, hint } of entries) {
        upsert.run({ $term: term, $heard: heard ?? null, $hint: hint ?? null, $now: now });
      }
    }),
    removeTerm: (term) => db.run("DELETE FROM dictionary WHERE term = ?", [term]).changes > 0,
    setting: (key) =>
      db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get(key)
        ?.value ?? undefined,
    setSetting: (key, value) => {
      if (value === undefined) db.run("DELETE FROM settings WHERE key = ?", [key]);
      else {
        db.run(
          "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
          [key, value],
        );
      }
    },
    close: () => db.close(),
  };
}
