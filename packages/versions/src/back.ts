import { createHash } from "node:crypto";
import { readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { oneFile } from "./bytes.ts";
import { checkId, must, mustSteps, projectOf, saveNow } from "./git.ts";
import { hadIn, isCopy, treeOf } from "./had.ts";
import { fits, hidden, isEdit, isLibrary, linked, on, starts } from "./holds.ts";
import { nameIn, plays } from "./plays.ts";
import { runSync } from "./steps.ts";
import { bringShown, threadDir } from "./threads.ts";
import { Told } from "./told.ts";

/** Putting a version's files back in a folder: going back to it, or keeping a thread's in the project. */

/** The sources a change made, each with the id of what it holds, and the folders made for them, ending in `/`. */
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
  const held = treeOf(top, id);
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
    return other === undefined || !oneFile(join(top, name), join(top, other));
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
  for (const n of names) {
    if (isEdit(n) || at(n)) continue;
    made.set(n, held.get(n) ?? "");
    for (let up = dirname(n); up !== "." && !at(up); up = dirname(up)) made.set(`${up}/`, "");
  }
  // The names are exact, and too many for a command line.
  const from = ["--pathspec-from-file=-", "--pathspec-file-nul"];
  const args = ["restore", `--source=${id}`, "--staged", "--worktree", ...from];
  runSync(mustSteps(top, ["--literal-pathspecs", ...args], names.join("\0")));
  return links;
}

/**
 * The files on disk in the folder at `top` that `putFiles` would leave in the way of version
 * `id`'s, since no version holds them (#867): a picture put there by hand, say. Saved first
 * (`saveNow`'s `also`), nothing's lost when they're replaced. Not one a version can't hold.
 */
export function inPlace(
  top: string,
  id: string,
  wants: (name: string) => boolean = () => true,
): string[] {
  const over = linked(top);
  const there = [...treeOf(top, id)].filter(([name, blob]) => {
    if (isEdit(name) || hidden(name) || !wants(name) || over(name)) return false;
    return fits(join(top, name)) && idAt(join(top, name)) !== blob;
  });
  if (!there.length) return [];
  const tracked = new Set(must(top, ["ls-files", "-z"]).split("\0"));
  return there.flatMap(([name]) => (tracked.has(name) ? [] : [name]));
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
    // The longest first, so a folder comes after what's in it.
    for (const [name, id] of [...made].sort(([a], [b]) => b.length - a.length)) {
      const file = join(top, name);
      try {
        // One written since holds something else, and isn't what was brought.
        if (name.endsWith("/")) rmdirSync(file);
        else if (idAt(file) === id) rmSync(file);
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
 * when nothing else would change, it's refused. So is going back to a version the project is at
 * already but for files `asNow` names: no new version's title could say so. Throws only sentences
 * for the user.
 */
export function goBack(dir: string, id: string): string {
  checkId(id);
  const top = projectOf(dir);
  if (!top) throw new Told("This folder isn't a project.");
  // The full reason can name a path or be git's own words: it goes to the log, not the user.
  const log = (error: unknown) =>
    console.error(`mockingbird: going back: ${(error as Error).message}`);
  try {
    saveNow(top);
  } catch (error) {
    log(error);
    throw new Told("Your latest changes couldn't be saved, so nothing was changed.");
  }
  const made: Made = new Map();
  let links: string[] = [];
  let went: string | undefined;
  let now = "";
  try {
    // Going back to a version that was itself a going back names what it went back to once.
    const [time = "0", ...said] = must(top, ["log", "-1", "--format=%ct%x09%s", id]).split("\t");
    const title = said
      .join("\t")
      .trim()
      .replace(/^(Went back to: )+(.*?)(, with [^,]* as (it is|they are) now)?$/, "$2");
    const over = inPlace(top, id);
    if (over.length) saveNow(top, undefined, undefined, over);
    links = putFiles(top, id, made);
    const but = links.length ? `, but not ${named(links)}, linked to another folder` : "";
    now = asNow(top, id, Number(time));
    went = saveNow(top, `Went back to: ${title}${but}${now}`);
    bringFiles(top);
  } catch (error) {
    log(error);
    try {
      putBack(top, made);
    } catch (undo) {
      log(undo);
      throw new Told(
        "That version couldn't be brought back, and the project couldn't be put back as it was. Its latest version is still there to go back to.",
      );
    }
    throw new Told("That version couldn't be brought back, so nothing was changed.");
  }
  if (went) return went;
  if (!links.length) {
    if (now) throw new Told(`Already at that version${now}.`);
    return "Already at that version.";
  }
  const what = links.length > 1 ? "are links to other folders" : "is a link to another folder";
  const it =
    links.length > 1 ? "Remove them, or put the real folders" : "Remove it, or put the real folder";
  throw new Told(
    `That version can't be brought back: ${named(links)} ${what}, and mockingbird doesn't write through one. ${it} back in place, then go back again.`,
  );
}

/**
 * What to say, now version `id` is back in the folder at `top`, of the files that aren't as they
 * were in it (#867): those it holds where one no version can hold is in the way, and those its
 * pages show that it doesn't hold and that changed since it was saved at `time`, too big or from
 * before versions held them. "" when there are none.
 */
function asNow(top: string, id: string, time: number): string {
  const held = treeOf(top, id);
  const over = linked(top); // what's behind a link is said by the link
  const stayed = [...held.keys()].filter((name) => {
    const path = join(top, name);
    return !isEdit(name) && !hidden(name) && !over(name) && !!on(path) && !fits(path);
  });
  const others = plays(top, starts(top)).flatMap(({ inside, what, page }) => {
    const name = nameIn(top, inside);
    if ((!page && what !== "file") || held.has(name) || hidden(name) || isLibrary(name)) return [];
    return [name];
  });
  const since = changedSince(top, id, time, others);
  const names = [...new Set([...stayed, ...since].map((name) => basename(name)))];
  if (!names.length) return "";
  const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
  const list = `${named(names.slice(0, 3))}${more}`;
  return `, with ${list} as ${names.length > 1 ? "they are" : "it is"} now`;
}

/**
 * Of `names`, files in the folder at `top` that version `id` of `time` doesn't hold, those that
 * changed since. A file's bytes can be older than its coming here, as a copy keeps the time it
 * had, so when it came counts too. That time moves with a new permission as well: a file that
 * still holds what the first version to have it did hasn't changed since that one, and nor has
 * the copy a thread was given. Two git runs however many there are.
 */
function changedSince(top: string, id: string, time: number, names: string[]): string[] {
  // A second over: a version's time is in whole ones.
  const after = (at: number, than: number) => at > (than + 1) * 1000;
  const newer = names.flatMap((name) => {
    const s = on(join(top, name));
    return s?.isFile() && after(Math.max(s.mtimeMs, s.ctimeMs), time) ? [{ name, s }] : [];
  });
  if (!newer.length) return [];
  const [had, first] = [hadIn(top), firstHeld(top, id)];
  const objects = resolve(top, must(top, ["rev-parse", "--git-path", "objects"]).trim());
  return newer.flatMap(({ name, s }) => {
    const was = first.get(name);
    const same = !!was && was.id === idAt(join(top, name));
    const saved = same ? savedAt(objects, was) : 0;
    const counts = (at: number) => after(at, time) && !(same && at > saved);
    const changed = counts(s.mtimeMs) || (counts(s.ctimeMs) && !isCopy(top, had, name));
    return changed ? [name] : [];
  });
}

type First = { time: number; commit: string; id: string };

/**
 * When a version was saved, in milliseconds by the disk's clock: a permission changed just after
 * it is in the same second as its time. git wrote its file in `objects` then. One that has since
 * been packed, or copied, says nothing: the end of the second after its time, then.
 */
function savedAt(objects: string, { time, commit }: First): number {
  const file = join(objects, commit.slice(0, 2), commit.slice(2));
  const at = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  return at >= time * 1000 && at < (time + 1) * 1000 ? at : (time + 1) * 1000;
}

/** Each file a version after `id` was the first to hold: that version, its time, and git's id of what it held. */
function firstHeld(top: string, id: string): Map<string, First> {
  const how = ["--raw", "-z", "--no-abbrev", "--no-renames", "--diff-filter=A"];
  const out = must(top, ["log", "--reverse", "--format=%ct %H", ...how, `${id}..HEAD`]);
  const first = new Map<string, First>();
  // A version's time, then ":<modes> <no id> <its id> A" and a name for each file it added.
  const tokens = out.split("\0").map((t) => t.replace(/^\n/, ""));
  let [time, commit] = [0, ""];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? "";
    if (!t.startsWith(":")) {
      const [at = "", hash = ""] = t.split(" ");
      if (t) [time, commit] = [Number(at), hash];
      continue;
    }
    const name = tokens[++i] ?? "";
    if (!first.has(name)) first.set(name, { time, commit, id: t.split(" ")[3] ?? "" });
  }
  return first;
}

/** Gives the thread at `top` the project's files that the pages of the version it went back to show and it hasn't got (#867). */
function bringFiles(top: string): void {
  try {
    const main = threadDir(top, "");
    if (resolve(main) !== resolve(top)) bringShown(main, top, true);
  } catch (error) {
    console.error(`mockingbird: going back, its files: ${(error as Error).message}`);
  }
}

const named = (links: string[]) => links.map((l) => `"${l}"`).join(" and ");
