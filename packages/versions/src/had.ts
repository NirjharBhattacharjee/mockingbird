import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitFolder, isEdit, on } from "./holds.ts";
import { runSync, type Steps } from "./steps.ts";
import { unreadable } from "./told.ts";

/**
 * What each file beside the edit (a picture, a source) was when the thread last had the
 * project's (#867), kept with the thread's own git files. It tells a picture the thread changed
 * from one the user has put a newer one of in the project since: keeping carries the first and
 * leaves the second. A thread with none, from before this, changed all it has. `none` marks a
 * clip the edit named and the project hadn't got when the thread started (`missing` in `clips.ts`).
 */
export type Had = Record<string, { id?: string; size?: number; at?: number; none?: true }>;

const file = (top: string) => join(gitFolder(top), "mockingbird-had.json");

export function hadIn(top: string): Had {
  try {
    const all = JSON.parse(readFileSync(file(top), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

/** Adds `more` to what the thread at `top` had. Never throws: without it, a picture counts as the thread's own. */
export function noteHad(top: string, more: Had): void {
  if (!Object.keys(more).length) return;
  try {
    const temp = `${file(top)}.tmp`;
    writeFileSync(temp, JSON.stringify({ ...hadIn(top), ...more }));
    renameSync(temp, file(top));
  } catch (error) {
    console.error(`mockingbird: noting a thread's files: ${(error as Error).message}`);
  }
}

/** What to note of the copy at `inside` in `top`, which no version holds. */
export const copied = (top: string, inside: string) => {
  const s = on(join(top, inside));
  return { size: s?.size, at: s?.mtimeMs };
};

/** Whether `name` in the folder at `top` is still the copy it was given. */
export function isCopy(top: string, had: Had, name: string): boolean {
  const [was, now] = [had[name], on(join(top, name))];
  return was?.at !== undefined && was.at === now?.mtimeMs && was.size === now.size;
}

/** Whether a file is still the project's from then in the thread, `mine`, and another in the project, `theirs`: git's ids, "" for none. */
export const isOlder = (had: Had, name: string, theirs: string, mine: string): boolean =>
  !isEdit(name) && !!theirs && !!mine && theirs !== mine && had[name]?.id === mine;

/** Each file version `id` of the folder at `top` holds, with git's id of what's in it. Throws when git can't say (#1355). */
export function treeOf(top: string, id: string): Map<string, string> {
  return runSync(treeSteps(top, id));
}

function* treeSteps(top: string, id: string): Steps<Map<string, string>> {
  const r = yield { dir: top, args: ["ls-tree", "-r", "-z", id] };
  if (!r.ok) throw unreadable(top, r.err);
  // Each "<mode> <type> <id>\t<path>".
  const lines = r.out.split("\0").filter(Boolean);
  return new Map(
    lines.map((l) => {
      const at = l.indexOf("\t");
      return [l.slice(at + 1), l.slice(0, at).split(" ")[2] ?? ""];
    }),
  );
}

/**
 * Notes, for the thread at `dir`, each file beside the edit that its latest version and the
 * project's at `main` have alike. `from` is what the thread it was started from had, if one.
 */
export function noteAlike(dir: string, main: string, from: Had = {}): void {
  const [mine, theirs] = [treeOf(dir, "HEAD"), treeOf(main, "HEAD")];
  const more: Had = {};
  for (const [name, id] of mine) {
    if (isEdit(name)) continue;
    if (theirs.get(name) === id) more[name] = { id };
    else if (from[name]?.id) more[name] = { id: from[name].id };
  }
  noteHad(dir, more);
}
