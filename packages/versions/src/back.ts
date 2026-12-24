import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkId, must, mustSteps, projectOf, saveNow } from "./git.ts";
import { hidden, isEdit, linked, on } from "./holds.ts";
import { runSync } from "./steps.ts";
import { videoLinked } from "./touched.ts";

/** Putting a version's files back in a folder: going back to it, or keeping a thread's in the project. */

/** The sources a change made, each with the id of what it holds. */
export type Made = Map<string, string>;

/**
 * Puts the files of version `id` that `wants` names into the project or thread at `top`, and
 * takes away those of the edit's own types it hasn't got: a source stays on disk (`holds.ts`),
 * since the version may be from before versions held them. Call it once `top` is saved, so what
 * goes is in a version. A file on disk that no version holds is left alone: a source past the
 * size limit, a link, or a hidden file an old version had. Nothing is written or taken away
 * through a linked folder; when that's a video's whole folder it throws before changing
 * anything, since the video couldn't be put back. Adds each source it makes to
 * `made`, for `putBack`.
 */
export function putFiles(
  top: string,
  id: string,
  made: Made,
  wants: (name: string) => boolean = () => true,
): void {
  const list = (args: string[]) => must(top, args).split("\0").filter(Boolean);
  const tracked = new Set(list(["ls-files", "-z"]));
  // Each "<mode> <type> <id>\t<path>".
  const held = new Map(
    list(["ls-tree", "-r", "-z", id]).map((l) => {
      const at = l.indexOf("\t");
      return [l.slice(at + 1), l.slice(0, at).split(" ")[2] ?? ""];
    }),
  );
  const at = (name: string) => on(join(top, name));
  // Where the disk takes two letter cases for one name, a file no version holds by this name
  // can be one it holds by the other.
  const cased = new Map([...tracked].map((n) => [n.toLowerCase(), n]));
  const unheld = (name: string): boolean => {
    const there = at(name);
    // git would take away a file or a link that's where one of the source's folders was.
    const up = dirname(name);
    if (!there)
      return !isEdit(name) && up !== "." && (at(up) ? !at(up)?.isDirectory() : unheld(up));
    const other = cased.get(name.toLowerCase());
    const same = other === undefined ? undefined : at(other);
    return !same || same.ino !== there.ino || same.dev !== there.dev;
  };
  const over = linked(top);
  const wanted = [...new Set([...tracked, ...held.keys()])].filter((n) => !hidden(n) && wants(n));
  const lost = wanted.find((n) => held.has(n) && isEdit(n) && over(n) && videoLinked(top, n));
  if (lost) throw new Error(`${over(lost)} is a link to another folder`);
  const names = wanted.filter(
    (n) => !over(n) && (tracked.has(n) ? held.has(n) || isEdit(n) : !unheld(n)),
  );
  if (!names.length) return;
  for (const n of names) if (!isEdit(n) && !at(n)) made.set(n, held.get(n) ?? "");
  // The names are exact, and too many for a command line.
  const from = ["--pathspec-from-file=-", "--pathspec-file-nul"];
  const args = ["restore", `--source=${id}`, "--staged", "--worktree", ...from];
  runSync(mustSteps(top, ["--literal-pathspecs", ...args], names.join("\0")));
}

/**
 * Puts the folder at `top` back as its latest version has it, after a change that failed:
 * everything was saved before it began, so nothing is lost. A source taken in since then,
 * which that version hasn't got, stays on disk, but for those in `made`: they go even when the
 * rest can't be put back, or the next version would take them in.
 */
export function putBack(top: string, made: Made): void {
  try {
    putBackVersion(top);
  } finally {
    for (const [name, id] of made) {
      const file = join(top, name);
      try {
        // One written since holds something else, and isn't what was brought.
        if (blobOf(readFileSync(file)) === id) rmSync(file);
      } catch {
        // Never made, or it can't be removed: why the rest failed is what's told.
      }
    }
  }
}

/** The id git gives a file holding `bytes`. */
const blobOf = (bytes: Buffer) =>
  createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

function putBackVersion(top: string): void {
  const args = ["diff", "--cached", "--name-only", "--no-renames", "--diff-filter=A", "-z", "HEAD"];
  const since = must(top, args)
    .split("\0")
    .filter((n) => n && !isEdit(n));
  if (since.length) {
    const out = ["update-index", "-z", "--force-remove", "--stdin"];
    runSync(mustSteps(top, out, since.join("\0")));
  }
  // Of a version with no files, git says there's nothing by that name.
  if (!must(top, ["ls-files"]) && !must(top, ["ls-tree", "--name-only", "HEAD"])) return;
  must(top, ["restore", "--source=HEAD", "--staged", "--worktree", "--", "."]);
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
  const made: Made = new Map();
  try {
    // Going back to a version that was itself a going back names what it went back to once.
    const title = must(top, ["log", "-1", "--format=%s", id])
      .trim()
      .replace(/^(Went back to: )+/, "");
    putFiles(top, id, made);
    return saveNow(top, `Went back to: ${title}`) ?? "Already at that version.";
  } catch (error) {
    log(error);
    try {
      putBack(top, made);
    } catch (undo) {
      log(undo);
      throw new Error(
        "That version couldn't be brought back, and the project couldn't be put back as it was. Its latest version is still there to go back to.",
      );
    }
    throw new Error("That version couldn't be brought back, so nothing was changed.");
  }
}
