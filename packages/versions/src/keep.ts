import { createHash } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type Project, save } from "@mockingbird/timeline";
import { read } from "@mockingbird/timeline/changes";
import { must, saveNow, unsaved, type Version, type Walked, walk } from "./git.ts";
import { headOf, threadDir } from "./threads.ts";

/**
 * Keeping a thread's edit as the project's (#370, #421, #441): whether a
 * thread has anything to keep, which of its versions the video is now, and
 * the keeping itself.
 */

/**
 * Whether the thread at `dir`, whose latest version is `mine`, holds work of its own: unsaved
 * changes, or a version the project's history (`project`, newest first) doesn't have. One
 * that only ever had what the project had then has nothing to keep (#421).
 */
function own(dirty: boolean, mine: () => string, project: () => Walked[]): boolean {
  if (dirty) return true;
  const id = mine();
  // A project with no version yet has none of the thread's.
  return !!id && !project().some((v) => v.id === id);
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

/** What a caller has read already, so `keeping` doesn't ask git again (#619). */
export type Known = {
  /** The project's folder. */
  main?: string;
  /** Whether the project holds unsaved work. */
  mainDirty?: boolean;
  /** The thread's versions, as `walk` gives them. */
  walked?: Walked[];
};

/**
 * What keeping the thread at `dir` would do, and its newest version holding the
 * project's latest saved edit, if one does: the version the video is now (#441).
 * None while the project has unsaved work, which no version holds. Work a failed
 * save left unsaved counts: keeping saves it first. The project's history is
 * walked once, and the thread's only when an answer needs it and `known` hasn't
 * got it (#585, #619). `top` is the project's latest
 * version, the video now (#666): unsaved work in the project folder isn't in it, so
 * isn't in `against`.
 */
export function keeping(
  dir: string,
  dirty = unsaved(dir),
  known: Known = {},
): { keeping: Keeping; inVideo?: string; top?: string; topTime?: number } {
  const main = known.main ?? threadDir(dir, "");
  // The project's versions: its latest edit, and whether the thread's latest is among them.
  const project = walk(main);
  const top = project[0]?.tree ?? "";
  let mainDirty = known.mainDirty;
  const projectDirty = () => (mainDirty ??= unsaved(main));
  let walked = known.walked;
  const log = () => (walked ??= walk(dir));
  const holds = (v?: Walked) => !!top && v?.tree === top;
  const here = top && !projectDirty() ? log().find(holds)?.id : undefined;
  const answer = (k: Keeping) => ({
    keeping: k,
    ...(here && { inVideo: here }),
    ...(project[0] && { top: project[0].id, topTime: project[0].time }),
  });
  const latest = () => (walked ? (walked[0]?.id ?? "") : headOf(dir));
  if (!own(dirty, latest, () => project)) return answer({ canKeep: false, current: false });
  // Unsaved work in the project isn't the thread's edit: keeping saves it, then replaces it.
  // Here the walk is made already: a project with a version and no unsaved work.
  if (!dirty && top && !projectDirty() && holds(log()[0])) {
    return answer({ canKeep: false, current: true });
  }
  const last = top && !log().some(holds) ? project[0] : undefined;
  const replaces = last && { id: last.id, time: last.time, title: last.title };
  return answer({ canKeep: true, current: false, ...(replaces && { replaces }) });
}

/** A file's bytes, 1 MB at a time: renders are too big to read whole. Each chunk is gone at the next. */
function* chunks(path: string): Generator<Buffer, void> {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.allocUnsafe(1 << 20);
    for (;;) {
      let n = 0;
      let got = 0;
      do {
        got = readSync(fd, buffer, n, buffer.length - n, null);
        n += got;
      } while (got && n < buffer.length);
      if (!n) return;
      yield buffer.subarray(0, n);
    }
  } finally {
    closeSync(fd);
  }
}

/** Whether `a` and `b` hold the same bytes: one file, or two alike. */
function same(a: string, b: string): boolean {
  const x = statSync(a, { throwIfNoEntry: false });
  const y = statSync(b, { throwIfNoEntry: false });
  if (!x?.isFile() || !y?.isFile()) return false;
  if (x.dev === y.dev && x.ino === y.ino) return true;
  if (x.size !== y.size) return false;
  const other = chunks(b);
  try {
    for (const chunk of chunks(a)) {
      if (!other.next().value?.equals(chunk)) return false;
    }
    return true;
  } finally {
    other.return();
  }
}

/** 8 hex of the hash of a file's bytes. */
function hashOf(path: string): string {
  const hash = createHash("sha256");
  for (const chunk of chunks(path)) hash.update(chunk);
  return hash.digest("hex").slice(0, 8);
}

/**
 * Gives a file the thread made a name of its own when the project has a
 * different file by its name (#572): `title-motion-1.mp4` becomes
 * `title-motion-1-<8 hex of its bytes>.mp4`, and the thread's edit plays that,
 * with its word fixes. A hash a name already ends in is replaced, not added to,
 * when the project has the name without it: a date there stays.
 * The old name stays, so the thread is whole whatever fails next. It's a hard
 * link on purpose: a later render over the old name shows in the thread's edit,
 * while the project's copy never follows. A disk without hard links gets a
 * copy, which doesn't follow either. Runs before the thread is saved, so the
 * kept edit and the thread's are one, and older project versions keep playing
 * the old file. A name taken by the same bytes is left alone: `carry` reuses
 * that file. A hash name taken by other bytes, in either folder, refuses the
 * keep. Puts each project file's text from before into `before`.
 */
function rename(dir: string, main: string, before: Map<string, string>): void {
  // What no version holds: only these are the thread's own renders.
  const ignored = new Set(
    must(dir, ["ls-files", "-z", "-o", "-i", "--exclude-standard"]).split("\0"),
  );
  const names = must(dir, ["ls-files", "-z", "-c", "-o", "--exclude-standard", "*.json"]);
  const changed = new Map<string, Project>();
  const hashes = new Map<string, string>(); // a file named by several items is hashed once
  for (const name of new Set(names.split("\0").filter(Boolean))) {
    const file = join(dir, name);
    const project = existsSync(file) ? read(readFileSync(file, "utf8")) : undefined;
    for (const item of project ? [...project.clips, ...project.inserts, ...project.audio] : []) {
      if (!item.path || isAbsolute(item.path)) continue;
      const from = resolve(dirname(file), item.path);
      const inside = relative(dir, from);
      if (!ignored.has(inside.split(sep).join("/"))) continue; // a version holds it, or it's outside
      const to = join(main, inside);
      if (!existsSync(to) || same(from, to)) continue;
      if (!lstatSync(from, { throwIfNoEntry: false })?.isFile()) continue;
      const ext = extname(from);
      const hash = hashes.get(from) ?? hashOf(from);
      hashes.set(from, hash);
      const full = from.slice(0, from.length - ext.length);
      const bare = full.replace(/-[0-9a-f]{8}$/, "");
      const stem = existsSync(join(main, relative(dir, `${bare}${ext}`))) ? bare : full;
      const named = `${stem}-${hash}${ext}`;
      for (const taken of [named, join(main, relative(dir, named))]) {
        if (existsSync(taken) && !same(from, taken)) {
          throw new Error(`${taken} holds other bytes than ${from}`);
        }
      }
      if (!existsSync(named)) {
        try {
          linkSync(from, named);
        } catch {
          try {
            copyFileSync(from, named); // a disk without hard links
          } catch (error) {
            rmSync(named, { force: true }); // part of a file would block the next keep
            throw error;
          }
        }
      }
      item.path = item.path.slice(0, -basename(from).length) + basename(named);
      for (const fix of project?.words ?? []) {
        if (resolve(dirname(file), fix.path) === from) fix.path = item.path;
      }
      changed.set(file, project as Project);
    }
  }
  for (const [file, project] of changed) {
    before.set(file, readFileSync(file, "utf8"));
    save(file, project);
  }
}

/**
 * Copies into the project folder the files the thread's edit plays that no
 * version holds and the project doesn't have: a motion render made in the
 * thread and laid over the video. Without them the kept edit would name
 * files that only the thread has. A name the project has is skipped: by now
 * `rename` has made it the same file, or the keep was refused. Adds each file
 * and folder it makes to `made` and `folders`, so a keep that fails can take
 * them away again.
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
  if (
    !own(
      unsaved(dir),
      () => headOf(dir),
      () => walk(main),
    )
  ) {
    throw new Error("This thread has no edit of its own to keep.");
  }
  const before = new Map<string, string>();
  try {
    saveNow(main); // first, so its failing leaves nothing of the thread's to put back
    rename(dir, main, before);
    saveNow(dir);
  } catch (error) {
    console.error(`mockingbird: keeping: ${(error as Error).message}`);
    try {
      for (const [file, text] of before) {
        writeFileSync(`${file}.tmp`, text); // whole or not at all: the disk may be full
        renameSync(`${file}.tmp`, file);
      }
    } catch (undo) {
      console.error(`mockingbird: keeping, putting the thread back: ${(undo as Error).message}`);
      throw new Error("Your latest changes couldn't be saved.");
    }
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
