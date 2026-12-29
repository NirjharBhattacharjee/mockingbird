/** `data.db`'s colour notes (docs/DATABASE.md §4): what the user says about colour, and grades they liked. */
import type { Database } from "bun:sqlite";

/** The most facts kept. Every one of them is in every whole-project reply, so a list without an end would push out what a call is for. */
export const FACTS = 12;

/** What a note says, whoever's word it is. */
export type ColourWords = {
  /** The user's words, on one line. */
  said: string;
  /** A liked grade in the engine's words, and the name of the video it's from. Neither: a fact. */
  liked?: { grade: string; video: string };
};
export type NewColourNote = ColourWords & {
  /** Whether the user said yes to it themselves, or it's only an agent's word. */
  confirmed: boolean;
};
export type ColourNote = NewColourNote & { id: number; at: number };

// Safe to run twice, as step 5 is: v0.3.2 and earlier set user_version back to 4.
export const COLOUR_NOTES = `CREATE TABLE IF NOT EXISTS colour_note (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  said        TEXT NOT NULL,
  grade       TEXT,
  video       TEXT,
  confirmed   INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
)`;

/** Words as they're compared. The joiners Bangla, Persian and emoji are written with show nothing of their own. */
const plain = (said: string) =>
  said
    .replace(/\u200C|\u200D|\uFE0E|\uFE0F/g, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[\s…\p{Sentence_Terminal}]+$/u, "")
    .trim();

/** Whether two notes are one, but for case, spacing and a full stop at the end: the same fact, or the same words of the same video's grade. */
export const sameNote = (a: ColourWords, b: ColourWords) =>
  plain(a.said) === plain(b.said) && a.liked?.video === b.liked?.video;

type Row = {
  id: number;
  said: string;
  grade: string | null;
  video: string | null;
  confirmed: number;
  created_at: number;
};

export function colourNotes(db: Database) {
  const all = (): ColourNote[] =>
    db
      .query<Row, []>("SELECT * FROM colour_note ORDER BY id")
      .all()
      .map(({ id, said, grade, video, confirmed, created_at }) => ({
        ...{ id, said, confirmed: confirmed > 0, at: created_at },
        ...(grade !== null && { liked: { grade, video: video ?? "" } }),
      }));
  const keep = db.transaction((note: NewColourNote): ColourNote | undefined => {
    const notes = all();
    const { said, liked } = note;
    const [grade, video, at] = [liked?.grade ?? null, liked?.video ?? null, Date.now()];
    const had = notes.find((n) => sameNote(n, note));
    if (had) {
      // The user said yes to that grade, so an agent's word can't put another under their name.
      if (had.confirmed && !note.confirmed && had.liked?.grade !== liked?.grade) return had;
      const confirmed = had.confirmed || note.confirmed;
      db.run("UPDATE colour_note SET grade = ?, confirmed = ?, created_at = ? WHERE id = ?", [
        ...[grade, Number(confirmed), at, had.id],
      ]);
      return { ...had, liked, confirmed, at };
    }
    if (!liked && notes.filter((n) => !n.liked).length >= FACTS) return;
    const { lastInsertRowid } = db.run(
      "INSERT INTO colour_note (said, grade, video, confirmed, created_at) VALUES (?, ?, ?, ?, ?)",
      [said, grade, video, Number(note.confirmed), at],
    );
    return { ...note, id: Number(lastInsertRowid), at };
  });
  return {
    /** Every note, by its number. */
    colourNotes: all,
    /** Keeps a note, or renews the one that says the same, whose yes from the user stays, and the grade they said it of. Nothing back when it's one fact too many. */
    keepColourNote: (note: NewColourNote) => keep.immediate(note),
    /** Forgets a note, and gives it back if there was one. Its number isn't used again. */
    removeColourNote(id: number): ColourNote | undefined {
      const note = all().find((n) => n.id === id);
      return db.run("DELETE FROM colour_note WHERE id = ?", [id]).changes ? note : undefined;
    },
  };
}
