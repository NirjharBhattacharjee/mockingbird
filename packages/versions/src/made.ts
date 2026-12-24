import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type Project, save } from "@mockingbird/timeline";
import { read } from "@mockingbird/timeline/changes";
import { chunks, hashOf, same } from "./bytes.ts";
import { must } from "./git.ts";
import { jsons, linked, on, projectIn } from "./holds.ts";
import { videoOf } from "./touched.ts";

/**
 * The files keeping a thread carries between its folder and the project's, besides the versions'
 * own: only files that are in the thread, never what a link there leads to.
 */

/** The link that `inside`, a path from the folder `top`, is or is reached through: a symlink, or a junction on Windows. */
function linkTo(top: string, inside: string): string | undefined {
  const name = inside.split(sep).join("/");
  return linked(top)(name) ?? (on(join(top, inside))?.isSymbolicLink() ? name : undefined);
}

/** Where `path` leads, links followed, whether or not anything is there. */
function leads(path: string, hops = 40): string {
  try {
    return realpathSync.native(path);
  } catch {
    const up = dirname(path);
    if (up === path) return path;
    const folder = leads(up, hops);
    if (!hops || !on(path)?.isSymbolicLink()) return join(folder, basename(path));
    return leads(resolve(folder, readlinkSync(path)), hops - 1);
  }
}

/** Each file in the thread at `dir`, from its top, that the edit of the videos in `own` plays. */
function played(dir: string, own: Set<string>): Set<string> {
  const all = new Set<string>();
  for (const name of jsons(dir)) {
    if (!own.has(videoOf(name))) continue;
    const file = join(dir, name);
    const project = projectIn(file);
    for (const { path } of project
      ? [...project.clips, ...project.inserts, ...project.audio]
      : []) {
      if (!path || isAbsolute(path)) continue;
      const inside = relative(dir, resolve(dirname(file), path));
      if (inside && !inside.startsWith("..") && !isAbsolute(inside)) all.add(inside);
    }
  }
  return all;
}

/**
 * Why a clip of the thread at `dir` can't be carried to the project at `main`, in a sentence for
 * the user with what to do; undefined when they all can. One that's a link, or behind one, isn't
 * a file in the thread, unless it leads to the project's own by that name: mockingbird's links
 * to the library do. Nor is anything written through a link in the project that leads nowhere.
 */
export function strayClip(dir: string, main: string, own: Set<string>): string | undefined {
  for (const inside of played(dir, own)) {
    const [from, to] = [join(dir, inside), join(main, inside)];
    const name = inside.split(sep).join("/");
    if (linkTo(dir, inside)) {
      if (leads(from) === leads(to)) continue;
      return `This edit can't be kept: the clip "${name}" is a link, or in a linked folder, so it isn't a file in this thread. Ask the agent to put the real file there, then keep it again.`;
    }
    const link = on(from)?.isFile() ? linkTo(main, inside) : undefined;
    if (link && !existsSync(join(main, link))) {
      return `This edit can't be kept: "${link}" in the project is a link that leads nowhere, and the clip "${name}" would go there. Remove the link, then keep it again.`;
    }
  }
}

/**
 * Opens the file `inside` the thread at `dir` to read. What's open is checked, not only the
 * path: one swapped for a link since `strayClip` looked is an error.
 */
function openOwn(dir: string, inside: string): number {
  const path = join(dir, inside);
  const wrong = () => new Error(`${path} isn't a file in the thread`);
  if (!on(path)?.isFile()) throw wrong();
  // Windows has neither flag: there the check below is what stops it.
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = constants;
  const fd = openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  if (isOpen(fd, path) && !linkTo(dir, inside)) return fd;
  closeSync(fd);
  throw wrong();
}

/** Whether the open file `fd` is the regular file at `path`. */
function isOpen(fd: number, path: string): boolean {
  const [file, there] = [fstatSync(fd), on(path)];
  return file.isFile() && !!there?.isFile() && file.ino === there.ino;
}

/** Copies the open file `fd` to `to`, which mustn't be there, not even as a link. `made` hears once it is. */
function copyOpen(fd: number, to: string, made: () => void): void {
  const out = openSync(to, "wx", fstatSync(fd).mode & 0o777);
  try {
    made();
    for (const chunk of chunks(fd)) {
      for (let n = 0; n < chunk.length; ) n += writeSync(out, chunk, n);
    }
  } finally {
    closeSync(out);
  }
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
      // Through a link it's the project's own file: `strayClip` refused any other.
      if (!existsSync(to) || linkTo(dir, inside) || !on(from)?.isFile()) continue;
      const fd = openOwn(dir, inside);
      let named: string;
      try {
        if (same(fd, to)) continue;
        const ext = extname(from);
        const hash = hashes.get(from) ?? hashOf(fd);
        hashes.set(from, hash);
        const full = from.slice(0, from.length - ext.length);
        const bare = full.replace(/-[0-9a-f]{8}$/, "");
        const stem = existsSync(join(main, relative(dir, `${bare}${ext}`))) ? bare : full;
        named = `${stem}-${hash}${ext}`;
        for (const taken of [named, join(main, relative(dir, named))]) {
          if (existsSync(taken) && !same(fd, taken)) {
            throw new Error(`${taken} holds other bytes than ${from}`);
          }
        }
        if (!existsSync(named)) twin(fd, from, named);
      } finally {
        closeSync(fd);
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

/** Gives the file open as `fd`, at `from`, the name `named` too: a hard link, or a copy on a disk without them. */
function twin(fd: number, from: string, named: string): void {
  try {
    linkSync(from, named);
  } catch {
    let made = false;
    try {
      copyOpen(fd, named, () => {
        made = true;
      });
    } catch (error) {
      if (made) rmSync(named, { force: true }); // part of a file would block the next keep
      throw error;
    }
    return;
  }
  if (isOpen(fd, named)) return;
  rmSync(named, { force: true });
  throw new Error(`${from} changed while it was read`);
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
  for (const inside of played(dir, own)) {
    const to = join(main, inside);
    // Through a link it's the project's own file: `strayClip` refused any other.
    if (existsSync(to) || linkTo(dir, inside) || !on(join(dir, inside))?.isFile()) continue;
    const fd = openOwn(dir, inside);
    try {
      for (let d = dirname(to); !existsSync(d); d = dirname(d)) folders.push(d);
      mkdirSync(dirname(to), { recursive: true });
      // Before its bytes: a copy cut short by a full disk is taken away too.
      copyOpen(fd, to, () => made.push(to));
    } finally {
      closeSync(fd);
    }
  }
}
