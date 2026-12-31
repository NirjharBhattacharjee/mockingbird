import type { ColourNote, ColourNotes } from "@mockingbird/wire";
import { readNotes, removeNote, yesTo } from "../colour/notes/notes.ts";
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
  if (what === "yes") {
    if (!yesTo({ id: seen.id, said: seen.said, liked: seen.liked }, home)) {
      throw new Refuse(409, CHANGED);
    }
  } else if (readNotes(home).some((n) => n.id === seen.id)) {
    // One that's already gone is what was asked for.
    removeNote(seen.id, home);
  }
  return listed();
}
