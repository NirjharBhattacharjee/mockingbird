import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { read } from "@mockingbird/timeline/changes";
import { missing } from "./clips.ts";
import { git, must, nothingSaved, projectId, projectOf, setting } from "./git.ts";
import { copied, type Had, hadIn, isCopy, noteAlike, noteHad } from "./had.ts";
import { hidden, isLibrary, mainOf, on } from "./holds.ts";
import { copyKept } from "./kept.ts";
import { link, unlinkLibrary } from "./links.ts";
import { copyWhole, linkTo, openOwn } from "./own.ts";
import { nameIn, plays, slashed } from "./plays.ts";
import { removeDir } from "./remove.ts";
import { runSync } from "./steps.ts";
import { tidyLater } from "./tidy.ts";
import { unreadable } from "./told.ts";

/**
 * A project's threads (#370). A thread is its own copy of the edit, a git
 * worktree on its own branch, so several agents can work on one project at
 * once. Threads live under mockingbird's home, never inside `.git`: an agent
 * refuses to edit files there.
 */

export type Thread = { name: string; dir: string };

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;

function checkName(name: string): string {
  if (!NAME.test(name) || name.includes("..") || name.endsWith(".lock")) {
    throw new Error(`${JSON.stringify(name)} isn't a thread name: letters, digits, . _ -`);
  }
  return name;
}

/**
 * The project's threads. The first is the project folder itself. Each path
 * is the system's own form: git gives `C:/a/b` on Windows, `resolve` makes it
 * `C:\a\b` like every other path the engine hands out.
 */
export function threads(dir: string): Thread[] {
  return listed(dir).filter((t) => t.name);
}

/** Every folder git lists for the project, one with no branch too (its name is ""). */
function listed(dir: string): Thread[] {
  return must(dir, ["worktree", "list", "--porcelain"])
    .split("\n\n")
    .map((block) => {
      const dir = /^worktree (.+)$/m.exec(block)?.[1];
      return {
        dir: dir ? resolve(dir) : "",
        name: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? "",
      };
    })
    .filter((t) => t.dir);
}

/** The folder of the thread called `name`; "" is the project folder itself. */
export function threadDir(dir: string, name: string): string {
  const all = threads(dir);
  const t = name ? all.find((x) => x.name === name) : all[0];
  if (!t) throw new Error(`No thread called ${JSON.stringify(name)}.`);
  return t.dir;
}

/** Each thread keeps its own renders; everything else that isn't versioned is the project's. */
const OWN = new Set(["renders"]);

/**
 * Links what the project folder holds but doesn't version (footage, assets,
 * a source file beside a project file) into `thread`, so a clip's relative
 * path finds its file there too. `footage/` and `assets/` are linked as
 * folders: a file added to them later is in every thread at once. Safe to
 * run again, which picks up a source added to the project since.
 */
export function linkLibrary(dir: string, thread: string): void {
  const main = threadDir(dir, "");
  const kept = must(main, ["ls-files", "-z", "-o", "-i", "--exclude-standard", "--directory"]);
  for (const entry of kept.split("\0").filter(Boolean)) {
    const name = entry.replace(/\/$/, "");
    // Only the top of the folder here: deeper, a render sits beside its project file.
    // A hidden one isn't a source either, and a thread must never write through a link to one.
    if (name.includes("/") || hidden(name) || OWN.has(name) || existsSync(join(thread, name))) {
      continue;
    }
    link(join(main, name), join(thread, name));
  }
  // Deeper, link exactly what the thread's project files name: a source kept
  // beside `videos/intro/project.json` comes along, a render there doesn't.
  for (const name of must(thread, ["ls-files", "-z", "*.json"]).split("\0").filter(Boolean)) {
    const file = join(thread, name);
    const project = existsSync(file) ? read(readFileSync(file, "utf8")) : undefined;
    for (const { path } of project
      ? [...project.clips, ...project.inserts, ...project.audio]
      : []) {
      if (!path || isAbsolute(path)) continue;
      const to = resolve(dirname(file), path);
      const from = resolve(main, dirname(name), path);
      const inside = relative(thread, to);
      if (inside.startsWith("..") || isAbsolute(inside)) continue; // outside the project: not ours to link
      if (existsSync(to) || !existsSync(from)) continue;
      mkdirSync(dirname(to), { recursive: true });
      link(from, to);
    }
  }
}

/**
 * Copies into `thread` each file of the folder `from` that its video needs and it hasn't got, and
 * that no version holds, being from before they did or too big for one (#867): what its pages
 * show, and a LUT. Not a link: a page can't read through one out of its own folder (#312), and
 * the thread's is its own to change. Hidden files stay out, as they do of a version. A page may
 * read the project's own library, which is linked whole. `isProject` unless `from` is another
 * thread, whose own files are this one's own too.
 */
export function bringShown(from: string, thread: string, isProject: boolean): void {
  const had: Had = {};
  const its = hadIn(from);
  const names = must(thread, ["ls-files", "-z", "*.json", "*.html"]).split("\0").filter(Boolean);
  for (const { inside, what } of plays(thread, names, { at: from })) {
    const name = slashed(inside);
    if (what === "clip" || hidden(name)) continue;
    if (isLibrary(name) && !OWN.has(name.split("/")[0] ?? "")) continue;
    if (on(join(thread, inside)) || !on(join(from, inside)) || linkTo(thread, inside)) continue;
    try {
      const fd = openOwn(from, inside);
      try {
        copyWhole(fd, join(thread, inside));
        const { atime, mtime } = fstatSync(fd);
        utimesSync(join(thread, inside), atime, mtime); // as old as it is: `goBack` asks
        const as = nameIn(thread, inside);
        if (isProject || isCopy(from, its, as)) had[as] = copied(thread, inside);
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      // The thread still opens; the graphic that needs this file says it's missing.
      console.error(`mockingbird: a graphic's file for a thread: ${(error as Error).message}`);
    }
  }
  noteHad(thread, had);
}

/** After a project folder was moved or renamed: points its threads, and their links, at where it is now. */
export function relinkThreads(dir: string): void {
  must(dir, ["worktree", "repair"]);
  for (const t of threads(dir).slice(1)) if (existsSync(t.dir)) linkLibrary(dir, t.dir);
}

/**
 * The library folders of the project or thread `dir` is in, as real paths:
 * what a page there may read besides its own folder. In a thread they're
 * links, and the real path is the project's.
 */
export function libraryFolders(dir: string): string[] {
  let top: string | undefined;
  try {
    top = projectOf(dir);
  } catch {
    // A page is drawn all the same: only one that shows the project's files needs this.
  }
  if (!top) return [];
  return ["footage", "assets"]
    .map((name) => join(top, name))
    .filter((folder) => existsSync(folder))
    .map((folder) => realpathSync.native(folder));
}

/**
 * The folder name a project's threads are kept under: its own name and its
 * id. A name as long as a folder's can be is cut to leave room for the id,
 * which is what tells two projects apart.
 */
function slot(main: string): string {
  const id = projectId(main) || "0";
  const name = basename(main).replace(/[^A-Za-z0-9._-]+/g, "-");
  return `${name.slice(0, 254 - id.length)}-${id}`;
}

/**
 * A new thread starting from `from`'s current version (the project folder
 * unless given), in `<home>/<project>/<name>`. `home` is where mockingbird
 * keeps threads, `~/.mockingbird/threads`.
 */
export function newThread(dir: string, name: string, home: string, from?: string): string {
  const main = threadDir(dir, "");
  if (!projectOf(main)) throw new Error(`${dir} isn't a project.`);
  const path = join(home, slot(main), checkName(name));
  if (existsSync(path)) throw new Error(`There's already a thread called ${JSON.stringify(name)}.`);
  // A thread starts from a version. A folder opened with only footage in it has none, since
  // footage isn't versioned, so the project gets a first one here with nothing in it.
  if (!headOf(main)) {
    must(main, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "Added to mockingbird"]);
  }
  mkdirSync(dirname(path), { recursive: true });
  must(from ?? main, ["worktree", "add", "-q", "-b", name, path]);
  try {
    noteAlike(path, main, from ? hadIn(from) : {});
    // A thread's own files too big for a version come from that thread, before the project's.
    if (from && resolve(from) !== resolve(main)) bringShown(from, path, false);
    if (from) copyKept(from, path);
    bringShown(main, path, true); // before the links, so a folder with a page's files in it is a real one
    linkLibrary(main, path);
    noteHad(path, { ...missing(path, main), ...hadIn(path) }); // what it did have still counts
  } catch (error) {
    takeBack(main, name, path);
    throw error;
  }
  return path;
}

/** Takes away a thread that couldn't be made whole, just made at `path`: it's in no list, so nothing else ever would (#1355). */
function takeBack(main: string, name: string, path: string): void {
  try {
    unlinkLibrary(path); // never what its links point at
    rmSync(path, { recursive: true, force: true });
    must(main, ["worktree", "remove", "--force", path]);
    must(main, ["branch", "-D", name]);
  } catch (error) {
    console.error(`mockingbird: taking back a half-made thread: ${(error as Error).message}`);
  }
}

/**
 * Deletes the thread called `name` from the project at `dir`: its folder and
 * its versions. Only what git lists as one of the project's threads is
 * removed, never the project folder or another branch, and a link in the
 * thread goes, not the library file it points at. A name with nothing left
 * is already deleted. A delete cut short after the folder went (a locked
 * branch, or a folder git forgot but couldn't remove) finishes on the next try:
 * the branch is marked before anything goes. `folder` is the thread's folder,
 * for one whose branch or registration is already gone.
 */
export async function removeThread(dir: string, name: string, folder?: string): Promise<void> {
  const [main, ...rest] = threads(dir);
  const real = (p: string) => (existsSync(p) ? realpathSync.native(p) : resolve(p));
  // Its branch deleted some other way: git still lists `folder`, with none, so it goes by its path.
  const lost =
    folder &&
    listed(dir)
      .slice(1)
      .find((x) => !x.name && real(x.dir) === real(folder));
  const t = rest.find((x) => x.name === name) ?? (lost ? { name, dir: lost.dir } : undefined);
  const mark = `branch.${name}.mockingbirdDeleting`;
  const has = git(dir, ["rev-parse", "-q", "--verify", `refs/heads/${name}`]);
  // Taken for none, its versions would stay for good once the thread is gone (#1355).
  if (!has.ok && !has.no) throw unreadable(dir, has.err);
  const branch = has.ok;
  if (!t && (main?.name === name || (branch && setting(dir, mark) !== "true"))) {
    throw new Error(`No thread called ${JSON.stringify(name)}.`);
  }
  tidyLater(mainOf(dir) ?? dir); // before anything goes, so one cut short is cleared too (#1362)
  if (t) {
    // The mark stays until the branch goes, so a retry after a half-removed thread finishes it.
    must(dir, ["config", mark, "true"]);
    // The folder first, by us: on Windows something can hold it a while, and git doesn't wait (#700).
    await removeThreadFolder(t.dir);
    // Only this thread's entry: a prune would forget every other thread whose folder is gone too.
    must(dir, ["worktree", "remove", "--force", t.dir]);
  } else if (folder && !listed(dir).some((x) => real(x.dir) === real(folder))) {
    // Git forgot it on a try that couldn't remove its folder (#596).
    await removeThreadFolder(folder);
  }
  if (branch)
    must(dir, ["branch", "-D", name]); // takes the mark with it
  else git(dir, ["config", "--unset", mark]);
}

/**
 * Deletes a thread's folder when its project's is gone, so there's no git to
 * ask: its links first, never what they point at.
 */
export async function removeThreadFolder(thread: string): Promise<void> {
  if (!existsSync(thread)) return;
  unlinkLibrary(thread);
  await removeDir(thread);
}

/** The latest version of the folder at `dir`, or "" before its first. Throws a `Told` when git can't say (#1355). */
export function headOf(dir: string): string {
  const r = git(dir, ["rev-parse", "-q", "--verify", "HEAD"]);
  if (!r.ok && !runSync(nothingSaved(dir))) throw unreadable(dir, r.err);
  return r.out.trim();
}
