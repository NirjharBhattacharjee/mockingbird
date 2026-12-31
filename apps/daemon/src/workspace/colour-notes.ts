import type { ColourNote, ColourNotes } from "@mockingbird/wire";
import { asSeen, readNotes, removeNote, yesTo } from "../colour/notes/notes.ts";
import { Refuse } from "./runs.ts";

/**
 * The colour notes, for the workspace's list of them (#1395): `GET` lists them, and `POST` takes a
 * note as the page showed it, to say yes to (`yes`) or to forget. Both answer the notes as they are.
 */

const CHANGED = "That note changed in the meantime. Read it again, then choose.";

export async function colourNotes(
  home: string,
  req: Request,
  what: string | undefined,
): Promise<ColourNotes> {
  const listed = () => ({ notes: readNotes(home) });
  if (!what && req.method === "GET") return listed();
  if (!what || req.method !== "POST")
    throw new Refuse(405, "There's nothing to get at that address.");
  const seen = (await req.json().catch(() => undefined)) as Partial<ColourNote> | undefined;
  if (typeof seen?.id !== "number" || typeof seen.said !== "string") {
    throw new Refuse(400, "That request couldn't be read. Reload the page and try again.");
  }
  const note = readNotes(home).find((n) => n.id === seen.id);
  // One that says something else by now is neither said yes to nor forgotten unread.
  if (note && !asSeen(note, { id: seen.id, said: seen.said, liked: seen.liked })) {
    throw new Refuse(409, CHANGED);
  }
  if (what === "yes") {
    if (!note) throw new Refuse(409, CHANGED);
    yesTo(note, home);
  } else if (note) {
    // One that's already gone is what was asked for.
    removeNote(note.id, home);
  }
  return listed();
}
