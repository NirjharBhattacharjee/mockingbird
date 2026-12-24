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
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type Project, save } from "@mockingbird/timeline";
import { read } from "@mockingbird/timeline/changes";
import { must } from "./git.ts";
import { neverHad, videoOf } from "./touched.ts";

/** The files keeping a thread carries between its folder and the project's, besides the versions' own. */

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
 * keep. Puts each project file's text from before into `before`. Only for `own`, the videos the
 * thread changed (`touched`): the rest of its edit isn't kept.
 */
export function rename(
  dir: string,
  main: string,
  own: Set<string>,
  before: Map<string, string>,
): void {
  // What no version holds: only these are the thread's own renders.
  const ignored = new Set(
    must(dir, ["ls-files", "-z", "-o", "-i", "--exclude-standard"]).split("\0"),
  );
  const names = must(dir, ["ls-files", "-z", "-c", "-o", "--exclude-standard", "*.json"]);
  const changed = new Map<string, Project>();
  const hashes = new Map<string, string>(); // a file named by several items is hashed once
  for (const name of new Set(names.split("\0").filter(Boolean))) {
    if (!own.has(videoOf(name))) continue;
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
 * them away again. Only for `own`, as `rename`.
 */
export function carry(
  dir: string,
  main: string,
  own: Set<string>,
  made: string[],
  folders: string[],
): void {
  for (const name of must(dir, ["ls-files", "-z", "*.json"]).split("\0").filter(Boolean)) {
    if (!own.has(videoOf(name))) continue;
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
 * Copies into the thread the sources only the project has of the videos in `own` (#988): a
 * graphic's source from before versions held them, or another thread's. Keeping leaves them in
 * the project, so the thread has them too, and the two are the same edit afterwards. A file
 * the thread has by that name is its own, and stays; a link there leads to the project's.
 */
export function share(dir: string, main: string, own: Set<string>): void {
  const never = neverHad(dir);
  for (const name of must(main, ["ls-files", "-z"]).split("\0").filter(Boolean)) {
    const to = join(dir, name);
    if (!own.has(videoOf(name)) || !never(name) || !existsSync(dirname(to))) continue;
    const there = lstatSync(to, { throwIfNoEntry: false });
    if (there && !there.isSymbolicLink()) continue;
    try {
      copyFileSync(join(main, name), `${to}.tmp`); // whole or not at all: the disk may be full
      renameSync(`${to}.tmp`, to);
    } catch (error) {
      rmSync(`${to}.tmp`, { force: true });
      throw error;
    }
  }
}
