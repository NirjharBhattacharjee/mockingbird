/**
 * What the user tells an agent about colour, and grades they liked, kept in data.db from one video
 * to the next. The engine asks the user before it keeps an agent's word, when their app can ask.
 */
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type ColourNote,
  type ColourWords,
  FACTS,
  type NewColourNote,
  openStore,
  type Store,
  sameNote,
} from "@mockingbird/store";
import type { Effect } from "../../effects/catalog.ts";
import type { Ask } from "../../project/look.ts";
import { mockingbirdHome } from "../../runtime.ts";
import { nameOf, projectIn } from "../read/project.ts";
import { likedWords, noteLine, notesShown, wordsOf } from "./words.ts";

/** Runs `use` on data.db. Not the dictionary's `withStore`: that imports an old dictionary.txt, and reading a note writes nothing. */
function withNotes<T>(home: string, use: (store: Store) => T): T {
  const store = openStore(join(home, "data.db"));
  try {
    return use(store);
  } finally {
    store.close();
  }
}

/** Every note, or none when there's no data.db: none is made. */
export const readNotes = (home = mockingbirdHome()): ColourNote[] =>
  existsSync(join(home, "data.db")) ? withNotes(home, (store) => store.colourNotes()) : [];

/** The notes' lines in a reply about a whole project. A data.db that can't be read costs the reply one line. */
export function noteLines(home = mockingbirdHome()): string[] {
  try {
    return notesShown(readNotes(home));
  } catch (error) {
    const why = (error as Error).message.replace(/\s+/g, " ").slice(0, 200);
    return [`The user's colour notes couldn't be read: ${why}`];
  }
}

const listOf = (notes: ColourNote[]) => notes.map(noteLine).join("\n");
export const listNotes = (home?: string) =>
  listOf(readNotes(home)) || "There are no colour notes yet.";

/** The grade of a project's clip or insert, in words, and the video's name. */
export function likedIn(file: string, id: string): NonNullable<ColourWords["liked"]> {
  const project = projectIn(file);
  const all = [...project.clips, ...project.inserts];
  const clip = all.find((c) => c.id === id);
  if (!clip)
    throw new Error(`No clip ${id} in the project; it has ${all.map((c) => c.id).join(", ")}.`);
  const grade = likedWords((clip.effects ?? []) as Effect[]);
  if (!grade)
    throw new Error(
      `Clip ${id} has no film, finishing, look or grade by hand to keep. What was done about its camera or its light is true of that clip only.`,
    );
  return { grade, video: nameOf(dirname(file)) };
}

const full = (notes: ColourNote[]) =>
  new Error(
    `There are ${FACTS} facts already, the most that are kept, so nothing was kept. The user can say which one goes, and \`remove\` takes its number:\n${listOf(notes.filter((n) => !n.liked))}`,
  );

function save(home: string, note: NewColourNote): ColourNote {
  mkdirSync(home, { recursive: true });
  return withNotes(home, (store) => {
    const kept = store.keepColourNote(note);
    if (!kept) throw full(store.colourNotes());
    return kept;
  });
}

/** What the user is asked: the exact words, and no id or path. */
const question = ({ said, liked }: ColourWords) =>
  liked
    ? `Remember, for every video, that you liked this grade? "${said}": ${liked.grade}, in the video "${liked.video}".`
    : `Remember this about colour, for every video? "${said}"`;

/** Whether the user said yes. False is no way to ask them; their no, or no answer, is an error. */
async function saidYes(note: ColourWords, home: string, ask?: Ask): Promise<boolean> {
  if (!ask || process.env.MOCKINGBIRD_LOOK_CONFIRM === "off") return false;
  const answer = await ask(question(note));
  if (answer === "accept") return true;
  if (answer === "cancel")
    throw new Error(
      "The user's app cancelled mockingbird's question about the note, so nothing was kept. Don't send it again: a run with nobody there cancels every question. The user can keep a fact themselves in a terminal, with `mockingbird color-notes add`.",
    );
  // The same words on an agent's word alone: the user has now said no to them.
  const had = readNotes(home).find((n) => !n.confirmed && sameNote(n, note));
  if (had) withNotes(home, (store) => store.removeColourNote(had.id));
  throw new Error(
    `The user said no to keeping the note, so nothing was kept${had ? `, and note ${had.id}, the same words from an agent, was forgotten` : ""}. Don't send it again.`,
  );
}

/** Keeps the user's words as an agent gives them, and says how to the agent. */
export async function keepNote(
  value: unknown,
  liked?: ColourWords["liked"],
  ask?: Ask,
  home = mockingbirdHome(),
): Promise<string> {
  const said = wordsOf(value);
  // All that can fail is tried before the user is asked.
  const notes = readNotes(home);
  const had = notes.find((n) => sameNote(n, { said, liked }));
  if (!had && !liked && notes.filter((n) => !n.liked).length >= FACTS) throw full(notes);
  // A note that's there keeps its own spelling, so that's what the user is asked about.
  const note = { said: had?.said ?? said, liked };
  // A yes was to the grade as well as to the words, so another grade is asked about.
  const known = !!had?.confirmed && had.liked?.grade === liked?.grade;
  const confirmed = known || (await saidYes(note, home, ask));
  if (had?.confirmed && !confirmed)
    throw new Error(
      `Note ${had.id} is a grade the user said yes to: ${noteLine(had)}. The clip's grade is different now and their app can't be asked, so the note stays as it is. Other words in \`said\` keep the new grade beside it.`,
    );
  const kept = save(home, { ...note, confirmed });
  const line = noteLine(kept);
  return confirmed
    ? `Kept, for every video: ${line}`
    : `Kept, for every video, on your word: the user wasn't asked. Give them its exact words and its number, ${kept.id}, which \`remove\` takes if they don't want it: ${line}`;
}

/** Forgets a note, and says its words. */
export function removeNote(value: unknown, home = mockingbirdHome()): string {
  const id = Number(value);
  const known = readNotes(home).some((n) => n.id === id);
  const gone = known && withNotes(home, (store) => store.removeColourNote(id));
  if (!gone) throw new Error(`There's no colour note ${value}.`);
  return `Forgotten: ${noteLine(gone)}`;
}

/**
 * The user's yes, from the workspace's list, to a note an agent wrote down. `seen` is the note as
 * the list showed it: one that's gone, or says something else by now, is left as it is.
 */
export function yesTo(seen: Pick<ColourNote, "id" | "said" | "liked">, home = mockingbirdHome()) {
  const note = readNotes(home).find((n) => n.id === seen.id);
  if (!note || note.said !== seen.said || note.liked?.grade !== seen.liked?.grade) return false;
  save(home, { said: note.said, liked: note.liked, confirmed: true });
  return true;
}

/** Keeps a fact the user typed in a terminal: their own word. */
export const addNote = (value: string, home = mockingbirdHome()) =>
  `Kept, for every video: ${noteLine(save(home, { said: wordsOf(value), confirmed: true }))}`;
