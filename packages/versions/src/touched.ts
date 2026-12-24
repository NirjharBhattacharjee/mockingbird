import { join } from "node:path";
import type { Change } from "@mockingbird/timeline/changes";
import { changes, git, must, statuses, unsavedFiles, type Walked } from "./git.ts";
import { fits, hidden, isEdit, linked, on } from "./holds.ts";
import { filesOf } from "./many.ts";
import { threadDir } from "./threads.ts";

/**
 * Which videos a thread changed (#987). Keeping replaces those and leaves every other video in
 * the project as it is. It goes by folder, since a video's project file and its pages belong
 * together: `videos/<name>/` is one, and everything outside those is one more, named "".
 */
export const videoOf = (name: string) => /^videos\/[^/]+(?=\/)/.exec(name)?.[0] ?? "";

/** Whether the folder of the video that `name` is of is reached through a link in the project at `top`. */
export function videoLinked(top: string, name: string): boolean {
  const video = videoOf(name);
  return !!video && !!linked(top)(`${video}/`);
}

/**
 * Whether keeping carries a file's change, given its status, to the project at `main`. Not a
 * hidden file's, and not a source's going: the project's stays, whether the thread deleted its
 * own, it grew too big, or it never had one (#988). Nor a source over one of the project's that
 * no version can hold, or anything that would be written through a linked folder; a video whose
 * whole folder is one counts, so keeping it is refused, not said to be done. Everything that
 * says what keeping does asks this.
 */
function carries(main: string, name: string, status: string): boolean {
  if (hidden(name)) return false;
  if (linked(main)(name)) return isEdit(name) && videoLinked(main, name);
  if (isEdit(name)) return true;
  const file = join(main, name);
  return !status.includes("D") && (!on(file) || fits(file));
}

/**
 * The videos the thread at `dir` changed in the versions the project's latest, `project`, hasn't
 * got ("" when the project has none), and in its unsaved work too when `dirty`. One it changed
 * and then went back on counts: the user can keep having gone back.
 */
export function touched(dir: string, main: string, project: string, dirty = false): Set<string> {
  const range = project ? `${project}..HEAD` : "HEAD";
  const log = ["log", "--format=", "--name-status", "--no-renames", "-z", range];
  // The newest change to each file is what the thread has now.
  const files = new Map<string, string>();
  if (dirty) {
    const now = unsavedFiles(dir);
    if (!now) throw new Error("mockingbird couldn't read this thread's latest changes.");
    for (const { status, name } of now) files.set(name, status);
  }
  for (const { status, name } of statuses(git(dir, log).out)) {
    if (!files.has(name)) files.set(name, status);
  }
  return new Set([...files].filter(([n, s]) => carries(main, n, s)).map(([n]) => videoOf(n)));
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
  const own = touched(dir, main, project === "root" ? "" : project);
  return changes(
    dir,
    project,
    mine,
    (name, status) => own.has(videoOf(name)) && carries(main, name, status),
  );
}

/**
 * Of the thread's versions `log`, those with the project's latest edit, `project`, of the
 * videos in `own`: keeping one would change nothing. One git run however many there are.
 */
export function alike(
  dir: string,
  main: string,
  project: Walked,
  log: Walked[],
  own: Set<string>,
): Set<string> {
  const pairs = log.map((v): [string, string] => [project.id, v.id]);
  const files = pairs.length ? filesOf(dir, pairs) : [];
  const differs = (i: number) =>
    files[i]?.some((f) => own.has(videoOf(f.name)) && carries(main, f.name, f.status));
  return new Set(own.size ? log.filter((_, i) => !differs(i)).map((v) => v.id) : []);
}

/** Whether version `id` has any of the edit of the videos in `own`. */
export const hasAny = (dir: string, id: string, own: Set<string>) =>
  must(dir, ["ls-tree", "-r", "-z", "--name-only", id])
    .split("\0")
    .some((n) => isEdit(n) && !hidden(n) && own.has(videoOf(n)));
