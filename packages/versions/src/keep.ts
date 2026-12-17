import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type Project, save } from "@mockingbird/timeline";
import { read } from "@mockingbird/timeline/changes";
import { git, must, saveNow, unsaved, type Version, versions } from "./git.ts";
import { headOf, threadDir } from "./threads.ts";

/**
 * Keeping a thread's edit as the project's (#370, #421, #441): whether a
 * thread has anything to keep, which of its versions the video is now, and
 * the keeping itself.
 */

/** The tree a folder's latest version holds, or "" before its first. */
const tree = (dir: string) => git(dir, ["rev-parse", "-q", "--verify", "HEAD^{tree}"]).out.trim();

/**
 * Whether the thread at `dir`, whose latest version is `mine`, holds work of
 * its own: unsaved changes, or a version the project's history doesn't have.
 * One that only ever had what the project had then has nothing to keep (#421).
 */
function own(dir: string, main: string, dirty: boolean, mine = () => headOf(dir)): boolean {
  if (dirty) return true;
  const id = mine();
  // A project with no version yet has none of the thread's: the run fails.
  return !!id && !git(main, ["merge-base", "--is-ancestor", id, "HEAD"]).ok;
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

/**
 * What keeping the thread at `dir` would do, and its newest version holding the
 * project's latest saved edit, if one does: the version the video is now (#441).
 * None while the project has unsaved work, which no version holds. Work a failed
 * save left unsaved counts: keeping saves it first. Each git run is made once at
 * most, and the thread's history is walked only when an answer needs it (#585).
 */
export function keeping(dir: string, dirty = unsaved(dir)): { keeping: Keeping; inVideo?: string } {
  const main = threadDir(dir, "");
  const top = tree(main);
  let mainDirty: boolean | undefined;
  const projectDirty = () => (mainDirty ??= unsaved(main));
  // "<tree> <id>" for every edit the thread had, newest first: where it started from, its own,
  // and what it kept. Walked once, and only when an answer needs it.
  let walked: string[] | undefined;
  const log = () => (walked ??= git(dir, ["log", "--format=%T %H"]).out.split("\n"));
  const holds = (l: string) => !!top && l.startsWith(`${top} `);
  const here =
    top && !projectDirty()
      ? log()
          .find(holds)
          ?.slice(top.length + 1)
      : undefined;
  const answer = (k: Keeping) => ({ keeping: k, ...(here && { inVideo: here }) });
  const latest = () => (walked ? (walked[0]?.split(" ")[1] ?? "") : headOf(dir));
  if (!own(dir, main, dirty, latest)) return answer({ canKeep: false, current: false });
  // Unsaved work in the project isn't the thread's edit: keeping saves it, then replaces it.
  // Here the walk is made already: a project with a version and no unsaved work.
  if (!dirty && top && !projectDirty() && holds(log()[0] ?? "")) {
    return answer({ canKeep: false, current: true });
  }
  const replaces = top && !log().some(holds) ? versions(main, 1)[0] : undefined;
  return answer({ canKeep: true, current: false, ...(replaces && { replaces }) });
}

/** Whether `a` and `b` hold the same bytes: one file, or two alike. */
function same(a: string, b: string): boolean {
  const x = statSync(a, { throwIfNoEntry: false });
  const y = statSync(b, { throwIfNoEntry: false });
  if (!x?.isFile() || !y?.isFile()) return false;
  if (x.dev === y.dev && x.ino === y.ino) return true;
  // ponytail: reads both whole; stream them if renders a thread keeps grow past a few hundred MB.
  return x.size === y.size && readFileSync(a).equals(readFileSync(b));
}

/**
 * Gives a file the thread made a name of its own when the project has a
 * different file by its name (#572): `title-motion-1.mp4` becomes
 * `title-motion-1-<8 hex of its bytes>.mp4`, and the thread's edit plays that.
 * The old name stays, as a hard link or a copy, so the thread is whole
 * whatever fails next. Runs before the thread is saved, so the kept edit and
 * the thread's are one, and older project versions keep playing the old file.
 * A name taken by the same bytes is left alone: `carry` reuses that file.
 */
function rename(dir: string, main: string): void {
  // What no version holds: only these are the thread's own renders.
  const ignored = new Set(
    must(dir, ["ls-files", "-z", "-o", "-i", "--exclude-standard"]).split("\0"),
  );
  const names = must(dir, ["ls-files", "-z", "-c", "-o", "--exclude-standard", "*.json"]);
  const changed = new Map<string, Project>();
  for (const name of new Set(names.split("\0").filter(Boolean))) {
    const file = join(dir, name);
    const project = existsSync(file) ? read(readFileSync(file, "utf8")) : undefined;
    for (const item of project ? [...project.clips, ...project.inserts, ...project.audio] : []) {
      if (!item.path || isAbsolute(item.path)) continue;
      const from = resolve(dirname(file), item.path);
      const inside = relative(dir, from);
      if (!ignored.has(inside.split(sep).join("/"))) continue; // a version holds it, or it's outside
      const to = join(main, inside);
      if (!existsSync(to) || same(from, to) || !lstatSync(from).isFile()) continue;
      const ext = extname(from);
      const hash = createHash("sha256").update(readFileSync(from)).digest("hex").slice(0, 8);
      const named = `${from.slice(0, from.length - ext.length)}-${hash}${ext}`;
      if (existsSync(named) && !same(from, named)) continue; // ponytail: 8 hex colliding; keeps today's skip
      if (!existsSync(named)) {
        try {
          linkSync(from, named);
        } catch {
          copyFileSync(from, named); // a disk without hard links
        }
      }
      item.path = `${item.path.slice(0, item.path.length - ext.length)}-${hash}${ext}`;
      changed.set(file, project as Project);
    }
  }
  for (const [file, project] of changed) save(file, project);
}

/**
 * Copies into the project folder the files the thread's edit plays that no
 * version holds and the project doesn't have: a motion render made in the
 * thread and laid over the video. Without them the kept edit would name
 * files that only the thread has. A name the project has is skipped: by
 * now, `rename` has made it the same file. Adds each file and folder it makes to `made`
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
    rename(dir, main);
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
