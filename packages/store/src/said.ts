import type { Database } from "bun:sqlite";

/** What the conversations and the saved settings say, looked through as text. */
export type SaidStore = {
  /** Whether a conversation's item or a saved setting holds `text`, in any case. No wildcards. */
  mentions(text: string): boolean;
  /**
   * Every conversation's item and saved setting, as the JSON it was saved as, about a megabyte at
   * a time (#892). Nothing is held open between two batches, so the caller can let other work in.
   * What's added meanwhile may come or not, and what's changed may come as it was.
   */
  said(): Iterable<string[]>;
};

// instr, not LIKE: the text is matched as it is.
const MENTIONS = `SELECT 1 FROM item WHERE instr(lower(json), lower(?1))
  UNION ALL SELECT 1 FROM setting WHERE instr(lower(value), lower(?1)) LIMIT 1`;

/** Characters in a batch, more when one row has more. */
const BATCH = 1 << 20;

const PAGES = [
  "SELECT rowid AS at, json AS text FROM item WHERE rowid > ? ORDER BY rowid",
  "SELECT rowid AS at, value AS text FROM setting WHERE rowid > ? ORDER BY rowid",
];

export function saidStore(db: Database): SaidStore {
  return {
    mentions: (text) => db.query(MENTIONS).get(text) !== null,
    *said() {
      for (const page of PAGES) {
        for (let after = 0, more = true; more; ) {
          const batch: string[] = [];
          let size = 0;
          more = false;
          // Its own statement, not `query`'s kept one: one left halfway can't be run again.
          const rows = db.prepare<{ at: number; text: string }, [number]>(page);
          try {
            for (const row of rows.iterate(after)) {
              batch.push(row.text);
              size += row.text.length;
              after = row.at;
              if (size < BATCH) continue;
              more = true;
              break;
            }
          } finally {
            rows.finalize();
          }
          if (batch.length) yield batch;
        }
      }
    },
  };
}
