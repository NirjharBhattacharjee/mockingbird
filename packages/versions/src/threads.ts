import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { read } from "@mockingbird/timeline/changes";
import {
  git,
  must,
  projectId,
  projectOf,
  saveNow,
  unsaved,
  type Version,
  versions,
} from "./git.ts";
import { link, unlinkLibrary } from "./links.ts";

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
const OWN = new Set(["renders", ".DS_Store"]);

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
    if (name.includes("/") || OWN.has(name) || existsSync(join(thread, name))) continue;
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
  const top = projectOf(dir);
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
  linkLibrary(main, path);
  return path;
}

/**
 * Deletes the thread called `name` from the project at `dir`: its folder and
 * its versions. Only what git lists as one of the project's threads is
 * removed, never the project folder or another branch, and a link in the
 * thread goes, not the library file it points at. A name with nothing left
 * is already deleted. A delete cut short after the folder went (a locked
 * branch) finishes on the next try: the branch is marked before anything goes.
 * `folder` is the thread's folder, for one whose branch is already gone.
 */
export function removeThread(dir: string, name: string, folder?: string): void {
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
  const branch = git(dir, ["rev-parse", "-q", "--verify", `refs/heads/${name}`]).ok;
  if (
    !t &&
    (main?.name === name || (branch && git(dir, ["config", "--get", mark]).out.trim() !== "true"))
  ) {
    throw new Error(`No thread called ${JSON.stringify(name)}.`);
  }
  if (t) {
    must(dir, ["config", mark, "true"]);
    if (existsSync(t.dir)) unlinkLibrary(t.dir);
    // Only this thread's entry: a prune would forget every other thread whose folder is gone too.
    must(dir, ["worktree", "remove", "--force", t.dir]);
    // Whatever git left behind (Windows can hold a file a moment longer).
    rmSync(t.dir, { recursive: true, force: true, maxRetries: 5 });
  }
  if (branch)
    must(dir, ["branch", "-D", name]); // takes the mark with it
  else git(dir, ["config", "--unset", mark]);
}

/**
 * Deletes a thread's folder when its project's is gone, so there's no git to
 * ask: its links first, never what they point at.
 */
export function removeThreadFolder(thread: string): void {
  if (!existsSync(thread)) return;
  unlinkLibrary(thread);
  rmSync(thread, { recursive: true, force: true, maxRetries: 5 });
}

/** The tree a folder's latest version holds, or "" before its first. */
const tree = (dir: string) => git(dir, ["rev-parse", "-q", "--verify", "HEAD^{tree}"]).out.trim();
const headOf = (dir: string) => git(dir, ["rev-parse", "-q", "--verify", "HEAD"]).out.trim();

/**
 * Whether the thread at `dir` holds work of its own: unsaved changes, or a
 * version the project's history doesn't have. One that only ever had what
 * the project had then has nothing to keep (#421).
 */
function own(dir: string, main: string, dirty: boolean): boolean {
  if (dirty) return true;
  const mine = headOf(dir);
  const top = headOf(main);
  return !!mine && !(top && git(main, ["merge-base", "--is-ancestor", mine, top]).ok);
}

export type Keeping = {
  /** Keeping would change the project's edit. */
  canKeep: boolean;
  /** The thread's own edit is the project's current one, with no unsaved work in the project. */
  current: boolean;
  /**
   * The project's latest version, when the thread never had that edit: it
   * was kept from another thread since this one started from the project,
   * and keeping replaces it.
   */
  replaces?: Version;
};

/** What keeping the thread at `dir` would do. Work a failed save left unsaved counts: keeping saves it first. */
export function keeping(dir: string, dirty = unsaved(dir)): Keeping {
  const main = threadDir(dir, "");
  if (!own(dir, main, dirty)) return { canKeep: false, current: false };
  const top = tree(main);
  // Unsaved work in the project isn't the thread's edit: keeping saves it, then replaces it.
  if (!dirty && tree(dir) === top && !unsaved(main)) return { canKeep: false, current: true };
  // Every edit the thread had: where it started from, its own, and what it kept.
  const had = new Set(git(dir, ["log", "--format=%T"]).out.split("\n"));
  const replaces = top && !had.has(top) ? versions(main, 1)[0] : undefined;
  return { canKeep: true, current: false, ...(replaces && { replaces }) };
}

/**
 * The thread at `dir`'s newest version holding the project's latest saved
 * edit, if one does: the version the video is now (#441). None while the
 * project has unsaved work, which no version holds.
 */
export function inVideo(dir: string): string | undefined {
  const main = threadDir(dir, "");
  const top = tree(main);
  if (!top || unsaved(main)) return;
  const log = git(dir, ["log", "--format=%T %H"]).out.split("\n");
  return log.find((l) => l.startsWith(`${top} `))?.slice(top.length + 1);
}

/**
 * Copies into the project folder the files the thread's edit plays that no
 * version holds and the project doesn't have: a motion render made in the
 * thread and laid over the video. Without them the kept edit would name
 * files that only the thread has. Adds each file and folder it makes to `made`
 * and `folders`, so a keep that fails can take them away again.
 */
function carry(dir: string, main: string, made: string[], folders: string[]): void {
  for (const name of must(dir, ["ls-files", "-z", "*.json"]).split("\0").filter(Boolean)) {
    const file = join(dir, name);
    const project = existsSync(file) ? read(readFileSync(file, "utf8")) : undefined;
    for (const { path } of project
      ? [...project.clips, ...project.inserts, ...project.audio]
      : []) {
      if (!path || isAbsolute(path)) continue;
      const from = resolve(dirname(file), path);
      const inside = relative(dir, from);
      if (inside.startsWith("..") || isAbsolute(inside)) continue;
      const to = join(main, inside);
      // A link is the project's own file already. Only what the thread made is copied.
      if (existsSync(to) || !lstatSync(from, { throwIfNoEntry: false })?.isFile()) continue;
      for (let d = dirname(to); !existsSync(d); d = dirname(d)) folders.push(d);
      mkdirSync(dirname(to), { recursive: true });
      made.push(to); // before the copy: one cut short by a full disk is taken away too
      copyFileSync(from, to);
    }
  }
}

/**
 * Makes the thread at `dir`'s edit the project folder's, as a new version
 * titled `Kept: <title>`, so the project's own edit before it can be gone
 * back to. A thread with nothing of its own is refused. Both folders' unsaved work is saved first; if that fails,
 * nothing is changed.
 */
export function keep(dir: string, title: string): string {
  const main = threadDir(dir, "");
  // Keeping it would only put back an edit the project has moved on from.
  if (!own(dir, main, unsaved(dir))) throw new Error("This thread has no edit of its own to keep.");
  try {
    saveNow(dir);
    saveNow(main);
  } catch (error) {
    console.error(`mockingbird: keeping: ${(error as Error).message}`);
    throw new Error("Your latest changes couldn't be saved, so nothing was changed.");
  }
  const id = must(dir, ["rev-parse", "HEAD"]).trim();
  const made: string[] = [];
  const folders: string[] = [];
  try {
    // ponytail: the thread's edit replaces the project's whole; joining two edits element by element is a later phase.
    must(main, ["restore", `--source=${id}`, "--staged", "--worktree", "--", "."]);
    carry(dir, main, made, folders);
    return saveNow(main, `Kept: ${title}`) ?? "Already the project's edit.";
  } catch (error) {
    // The full reason can name a path or be git's own words: it goes to the log, not the user.
    console.error(`mockingbird: keeping: ${(error as Error).message}`);
    // The project's edit was saved just above, so putting it back loses nothing (#428).
    // Only files this keep copied in are taken away; none of them was there before.
    const remove = (path: string, how: () => void) => {
      try {
        if (existsSync(path)) how();
      } catch (left) {
        // Left over, it's harmless: versions never hold it.
        console.error(`mockingbird: keeping, removing what it copied: ${(left as Error).message}`);
      }
    };
    for (const file of made) remove(file, () => rmSync(file));
    try {
      must(main, ["restore", "--source=HEAD", "--staged", "--worktree", "--", "."]);
    } catch (undo) {
      console.error(`mockingbird: keeping, putting the project back: ${(undo as Error).message}`);
      throw new Error(
        "This edit couldn't be kept, and the project couldn't be put back as it was. Its latest version is still there to go back to.",
      );
    }
    // Last, once the project's files are back: the folders made for the copies, deepest first.
    for (const folder of folders.sort((a, b) => b.length - a.length)) {
      remove(folder, () => rmdirSync(folder));
    }
    throw new Error("This edit couldn't be kept, so nothing was changed.");
  }
}
