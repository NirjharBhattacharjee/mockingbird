import { Database } from "bun:sqlite";

/** One step per release that changed a schema: SQL, or code. Append, never edit. */
export type Migration = string | ((db: Database) => void);

/**
 * Opens a SQLite file, creating it and bringing its schema up to date.
 * `PRAGMA user_version` records how many steps have run, so each runs once.
 * Every mockingbird process opens its databases this way; WAL and the busy
 * timeout let two of them write at once.
 */
export function openDb(path: string, migrations: Migration[]): Database {
  const db = new Database(path, { create: true });
  try {
    db.run("PRAGMA busy_timeout = 5000");
    db.run("PRAGMA journal_mode = WAL");
    // Immediate, so two mockingbirds starting at once can't both read version 0.
    db.transaction(() => {
      const { user_version: version } = db.query("PRAGMA user_version").get() as {
        user_version: number;
      };
      for (const step of migrations.slice(version)) {
        if (typeof step === "string") db.run(step);
        else step(db);
      }
      // Never lowered: a newer mockingbird's file stays at its version.
      db.run(`PRAGMA user_version = ${Math.max(version, migrations.length)}`);
    }).immediate();
  } catch (error) {
    // Left open, a damaged file couldn't be moved or deleted on Windows.
    db.close();
    throw error;
  }
  return db;
}
