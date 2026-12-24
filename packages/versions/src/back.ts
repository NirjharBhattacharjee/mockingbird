import { lstatSync } from "node:fs";
import { join } from "node:path";
import { checkId, must, mustSteps, projectOf, saveNow } from "./git.ts";
import { hidden } from "./holds.ts";
import { runSync } from "./steps.ts";

/** Putting a version's files back in a folder: going back to it, or keeping a thread's in the project. */

/**
 * Puts the files of version `id` that `wants` names into the project or thread at `top`, and
 * takes away those it hasn't got. Call it once `top` is saved, so what goes is in a version. A
 * file on disk that no version holds is left alone: a source past the size limit, a link, or
 * a hidden file an old version had.
 */
export function putFiles(
  top: string,
  id: string,
  wants: (name: string, held: boolean) => boolean = () => true,
): void {
  const list = (args: string[]) => must(top, args).split("\0").filter(Boolean);
  const tracked = new Set(list(["ls-files", "-z"]));
  const held = new Set(list(["ls-tree", "-r", "-z", "--name-only", id]));
  const names = [...new Set([...tracked, ...held])].filter(
    (n) =>
      !hidden(n) &&
      wants(n, held.has(n)) &&
      (tracked.has(n) || !lstatSync(join(top, n), { throwIfNoEntry: false })),
  );
  if (!names.length) return;
  // The names are exact, and too many for a command line.
  const from = ["--pathspec-from-file=-", "--pathspec-file-nul"];
  const args = ["restore", `--source=${id}`, "--staged", "--worktree", ...from];
  runSync(mustSteps(top, ["--literal-pathspecs", ...args], names.join("\0")));
}

/**
 * Puts the project back as it was at version `id`, as a new version, so
 * nothing in between is lost. What's unsaved is saved first; if that fails,
 * nothing is changed. Throws only sentences for the user.
 */
export function goBack(dir: string, id: string): string {
  checkId(id);
  const top = projectOf(dir);
  if (!top) throw new Error("This folder isn't a project.");
  // The full reason can name a path or be git's own words: it goes to the log, not the user.
  const log = (error: unknown) =>
    console.error(`mockingbird: going back: ${(error as Error).message}`);
  try {
    saveNow(top);
  } catch (error) {
    log(error);
    throw new Error("Your latest changes couldn't be saved, so nothing was changed.");
  }
  try {
    // Going back to a version that was itself a going back names what it went back to once.
    const title = must(top, ["log", "-1", "--format=%s", id])
      .trim()
      .replace(/^(Went back to: )+/, "");
    putFiles(top, id);
    return saveNow(top, `Went back to: ${title}`) ?? "Already at that version.";
  } catch (error) {
    log(error);
    // Everything was saved just above, so putting the latest version back loses nothing.
    try {
      must(top, ["restore", "--source=HEAD", "--staged", "--worktree", "--", "."]);
    } catch (undo) {
      log(undo);
      throw new Error(
        "That version couldn't be brought back, and the project couldn't be put back as it was. Its latest version is still there to go back to.",
      );
    }
    throw new Error("That version couldn't be brought back, so nothing was changed.");
  }
}
