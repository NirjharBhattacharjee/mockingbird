import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { checkId, must, mustSteps, projectOf, saveNow } from "./git.ts";
import { hidden, isEdit, linked, on } from "./holds.ts";
import { runSync } from "./steps.ts";
import { linkLibrary, threadDir } from "./threads.ts";

/** Putting a version's files back in a folder: going back to it, or keeping a thread's in the project. */

/** The sources a change made, each with the id of what it holds. */
export type Made = Map<string, string>;

/**
 * Puts the files of version `id` that `wants` names into the project or thread at `top`, and
 * takes away those of the edit's own types it hasn't got: a source stays on disk (`holds.ts`),
 * since the version may be from before versions held them. Call it once `top` is saved, so what
 * goes is in a version. A file on disk that no version holds is left alone: a source past the
 * size limit, a link, or a hidden file an old version had. Nothing is written or taken away
 * through a linked folder. Returns those that kept a file of the version's from being put back.
 * Adds each source it makes to `made`, for `putBack`.
 */
export function putFiles(
  top: string,
  id: string,
  made: Made,
  wants: (name: string) => boolean = () => true,
): string[] {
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
  // A source that's there stays as it is wherever it is, so only one that isn't counts.
  const lost = wanted.filter(
    (n) => held.has(n) && over(n) && (isEdit(n) ? idAt(join(top, n)) !== held.get(n) : !at(n)),
  );
  const links = [...new Set(lost.map((n) => over(n) ?? ""))];
  const names = wanted.filter(
    (n) => !over(n) && (tracked.has(n) ? held.has(n) || isEdit(n) : !unheld(n)),
  );
  if (!names.length) return links;
  for (const n of names) if (!isEdit(n) && !at(n)) made.set(n, held.get(n) ?? "");
  // The names are exact, and too many for a command line.
  const from = ["--pathspec-from-file=-", "--pathspec-file-nul"];
  const args = ["restore", `--source=${id}`, "--staged", "--worktree", ...from];
  runSync(mustSteps(top, ["--literal-pathspecs", ...args], names.join("\0")));
  return links;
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
        if (idAt(file) === id) rmSync(file);
      } catch {
        // Never made, or it can't be removed: why the rest failed is what's told.
      }
    }
  }
}

/** The id git gives what the file at `path` holds; undefined when there's none, or it can't be read. */
function idAt(path: string): string | undefined {
  try {
    const bytes = readFileSync(path);
    return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  } catch {
    return;
  }
}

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
 * nothing is changed. A linked folder is left as it is and the new version's title says so;
 * when nothing else would change, it's refused. Throws only sentences for the user.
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
  let links: string[] = [];
  let went: string | undefined;
  try {
    // Going back to a version that was itself a going back names what it went back to once.
    const title = must(top, ["log", "-1", "--format=%s", id])
      .trim()
      .replace(/^(Went back to: )+/, "");
    links = putFiles(top, id, made);
    const but = links.length ? `, but not ${named(links)}, linked to another folder` : "";
    went = saveNow(top, `Went back to: ${title}${but}`);
    bringFiles(top);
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
  if (went || !links.length) return went ?? "Already at that version.";
  const what = links.length > 1 ? "are links to other folders" : "is a link to another folder";
  const it =
    links.length > 1 ? "Remove them, or put the real folders" : "Remove it, or put the real folder";
  throw new Error(
    `That version can't be brought back: ${named(links)} ${what}, and mockingbird doesn't write through one. ${it} back in place, then go back again.`,
  );
}

/** Gives the thread at `top` the project's files that the version it went back to plays and it hasn't got (#867). */
function bringFiles(top: string): void {
  try {
    const main = threadDir(top, "");
    if (resolve(main) !== resolve(top)) linkLibrary(main, top);
  } catch (error) {
    console.error(`mockingbird: going back, its files: ${(error as Error).message}`);
  }
}

const named = (links: string[]) => links.map((l) => `"${l}"`).join(" and ");
