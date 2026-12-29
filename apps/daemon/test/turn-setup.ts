import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { places } from "../src/turn.ts";

/** Takes `home`'s places from `first` on, as other engines would. Gives what frees them. */
export function takePlaces(home: string, first = 0): () => void {
  mkdirSync(join(home, "turns"), { recursive: true });
  const held = Array.from({ length: places() - first }, (_, i) => {
    const db = new Database(join(home, "turns", `turn-${first + i}.lock`));
    db.run("PRAGMA journal_mode = MEMORY");
    db.run("BEGIN EXCLUSIVE");
    return db;
  });
  return () => {
    for (const db of held.splice(0)) db.close();
  };
}
