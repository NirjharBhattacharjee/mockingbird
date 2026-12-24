import { join } from "node:path";
import type { Change } from "@mockingbird/timeline/changes";
import { same } from "./bytes.ts";
import { changes, git, must, statuses, type Unsaved, unsavedFiles, type Walked } from "./git.ts";
import { type Had, hadIn, isOlder } from "./had.ts";
import { fits, hidden, isEdit, linked, on, videoOf } from "./holds.ts";
import { filesOf } from "./many.ts";
import { threadDir } from "./threads.ts";
import { Told } from "./told.ts";

/**
 * Which videos a thread changed (#987), by folder (`videoOf`). Keeping replaces those and leaves
 * every other video in the project as it is.
 *
 * Whether keeping carries a file's change, given its status, to the project at `main`. Not a
 * hidden file's, and not a source's going: the project's stays, whether the thread deleted its
 * own, it grew too big, or it never had one (#988). Nor a source over one of the project's that
 * no version can hold, or anything that would be written through a linked folder: when that's a
 * change the thread made, `inTheWay` refuses the keep. Everything that says what keeping does
 * asks this.
 */
function carries(main: string, name: string, status: string): boolean {
  if (hidden(name) || linked(main)(name)) return false;
  if (isEdit(name)) return true;
  const file = join(main, name);
  return !status.includes("D") && (!on(file) || fits(file));
}

/**
 * The files the thread at `dir` changed in the versions the project's latest, `project`, hasn't
 * got ("" when the project has none), and in its unsaved work too when `dirty`, each with git's
 * letters for its newest change: that's what the thread has now. `now` is that unsaved work,
 * when the caller has read it.
 */
export function changedIn(
  dir: string,
  project: string,
  dirty = false,
  now?: Unsaved[],
): Map<string, string> {
  const range = project ? `${project}..HEAD` : "HEAD";
  const log = ["log", "--format=", "--name-status", "--no-renames", "-z", range];
  const files = new Map<string, string>();
  if (dirty) {
    const all = now ?? unsavedFiles(dir);
    if (!all) throw new Told("mockingbird couldn't read this thread's latest changes.");
    for (const { status, name } of all) files.set(name, status);
  }
  for (const { status, name } of statuses(git(dir, log).out)) {
    if (!files.has(name)) files.set(name, status);
  }
  return files;
}

/**
 * The videos of the thread's `files` (`changedIn`) that keeping carries. One it changed and then
 * went back on counts: the user can keep having gone back.
 */
export const touched = (main: string, files: Map<string, string>): Set<string> =>
  new Set([...files].filter(([n, s]) => carries(main, n, s)).map(([n]) => videoOf(n)));

/**
 * Why keeping can't carry all the thread at `dir` changed, `files` (`changedIn`), to the project
 * at `main`, in a sentence for the user with what to do; undefined when it can. Without it a
 * keep would say it's done, and the change would go with the thread. A file that's the same on
 * both sides is no reason: nothing is left out.
 */
export function inTheWay(
  dir: string,
  main: string,
  files: Map<string, string>,
): string | undefined {
  const [here, there] = [linked(dir), linked(main)];
  const no = "This edit can't be kept:";
  const isFile = (path: string) => on(path)?.isDirectory() === false;
  const alike = (a: string, b: string) => {
    try {
      return same(a, b);
    } catch {
      return false; // one can't be read
    }
  };
  for (const name of files.keys()) {
    if (hidden(name)) continue;
    const [mine, its] = [join(dir, name), join(main, name)];
    const [away, over] = [here(name), there(name)];
    const has = isFile(mine);
    // The thread took it away: a source of the project's stays all the same (#988).
    if (!has && (!isEdit(name) || !isFile(its))) continue;
    // Through a link of the thread's, its versions haven't got it, so keeping takes the project's.
    if (has && alike(mine, its) && (over || !away || !isEdit(name))) continue;
    if (over) {
      return `${no} the folder "${over}" in the project is a link to another folder, and mockingbird doesn't write through one. Remove the link, or put the real folder back in its place, then keep it again.`;
    }
    if (away) {
      return `${no} the folder "${away}" in this thread is a link to another folder, so what's in it isn't saved with the thread. Ask the agent to put the real folder back in its place, then keep it again.`;
    }
    if (isEdit(name)) continue;
    if (!fits(mine)) {
      return `${no} "${name}" in this thread is over 5 MB, a link, or can't be read, so it isn't saved with the thread. It stays in the thread's folder: copy it from there to the same place in the project by hand, then keep it again.`;
    }
    if (isFile(its) && !fits(its)) {
      return `${no} the project's own "${name}" is over 5 MB, a link, or can't be read, so mockingbird doesn't replace it. Move it or give it another name, then keep it again.`;
    }
  }
}

/**
 * What keeping the thread at `dir` would change in the project, from the project's latest
 * version `project` ("root" when it has none) to the thread's, `mine`, in `changes`' words.
 * `main` is the project's folder.
 */
export function keepChanges(
  dir: string,
  project: string,
  mine: string,
  main = threadDir(dir, ""),
): Change[] {
  const own = touched(main, changedIn(dir, project === "root" ? "" : project));
  const older = olderIn(dir, project, mine);
  return changes(
    dir,
    project,
    mine,
    (name, status) => own.has(videoOf(name)) && !older.has(name) && carries(main, name, status),
  );
}

/**
 * The pictures and sources the thread at `dir` still has in its version `mine` as it was given
 * them, where the project has put another in place since, by its version `project`: keeping leaves
 * the project's (#867).
 */
export function olderIn(dir: string, project: string, mine: string): Set<string> {
  const had = hadIn(dir);
  if (project === "root" || !Object.keys(had).length) return new Set();
  const files = filesOf(dir, [[project, mine]])[0] ?? [];
  return new Set(files.filter((f) => isOlder(had, f.name, f.was, f.now)).map((f) => f.name));
}

/**
 * Of the thread's versions `log`, those with the project's latest edit, `project`, of the
 * videos in `own`: keeping one would change nothing. One git run however many there are.
 * `had` is what the thread was given (`hadIn`).
 */
export function alike(
  dir: string,
  main: string,
  project: Walked,
  log: Walked[],
  own: Set<string>,
  had: Had = hadIn(dir),
): Set<string> {
  const pairs = log.map((v): [string, string] => [project.id, v.id]);
  const files = pairs.length ? filesOf(dir, pairs) : [];
  const differs = (i: number) =>
    files[i]?.some(
      (f) =>
        own.has(videoOf(f.name)) &&
        !isOlder(had, f.name, f.was, f.now) &&
        carries(main, f.name, f.status),
    );
  return new Set(own.size ? log.filter((_, i) => !differs(i)).map((v) => v.id) : []);
}

/** Whether version `id` has any of the edit of the videos in `own`. */
export const hasAny = (dir: string, id: string, own: Set<string>) =>
  must(dir, ["ls-tree", "-r", "-z", "--name-only", id])
    .split("\0")
    .some((n) => isEdit(n) && !hidden(n) && own.has(videoOf(n)));
