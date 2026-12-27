import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  utimesSync,
  writeSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { areAlike, chunks, stampOf } from "./bytes.ts";
import { linked, on } from "./holds.ts";

/** Reading and copying only what's really a file in a thread or project, never what a link there leads to. */

/** The link that `inside`, a path from the folder `top`, is or is reached through: a symlink, or a junction on Windows. */
export function linkTo(top: string, inside: string): string | undefined {
  const name = inside.split(sep).join("/");
  return linked(top)(name) ?? (on(join(top, inside))?.isSymbolicLink() ? name : undefined);
}

/**
 * Opens the file `inside` the thread or project at `dir` to read. What's open is checked, not
 * only the path: one swapped for a link since `strayClip` looked is an error.
 */
export function openOwn(dir: string, inside: string): number {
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
export function isOpen(fd: number, path: string): boolean {
  // Bigints: two of Windows' file ids can round to one number.
  const file = fstatSync(fd, { bigint: true });
  const there = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return file.isFile() && !!there?.isFile() && file.ino === there.ino;
}

/** Copies made ready before a keep (`ready.ts`), by the `stamp` of the file each is of. */
export const staged = new Map<string, string>();

/** The mode of a copy of `fd`: it can be written, whatever the file could, or Windows won't remove it (#989). */
export const modeOf = (fd: number) => (fstatSync(fd).mode & 0o777) | 0o200;

/**
 * Makes `to`, where nothing is, share the disk space of the file open as `fd`, at `from` (#1077):
 * near instant whatever its size. False, with nothing left there, where the disk can't.
 */
export function clone(fd: number, from: string, to: string): boolean {
  if (process.platform === "win32") return false; // there it would be a plain copy
  try {
    accessSync(from, constants.W_OK);
  } catch (error) {
    // Locked in Finder: its clone would be too, and couldn't be taken away again.
    if ((error as NodeJS.ErrnoException).code !== "EACCES") return false;
  }
  if (on(to)) return false;
  try {
    copyFileSync(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE);
    chmodSync(to, modeOf(fd));
    // As new as a copy is: a clone has the file's own time.
    const now = new Date();
    utimesSync(to, now, now);
    // The system was given a path: what's there has to be what's open still, not a link put in its place.
    if (isOpen(fd, from) && on(to)?.isFile() && lstatSync(to).size === fstatSync(fd).size) {
      return true;
    }
  } catch {
    // Another disk, or one that can't share.
  }
  rmSync(to, { force: true });
  return false;
}

/** Moves the copy made ready of the file that was `was` to `to`. */
function take(was: string | undefined, to: string): boolean {
  const ready = staged.get(was ?? "");
  if (!ready) return false;
  try {
    renameSync(ready, to);
    return true;
  } catch {
    return false; // on another disk
  }
}

/**
 * Copies the open file `fd` to `to`, which mustn't be there, not even as a link. `made` hears once
 * it is. `from` is its path, checked by `openOwn`, for a disk that can share its space.
 */
function copyOpen(fd: number, to: string, made: () => void, from?: string): void {
  if (on(to)) throw new Error(`${to} is there already`);
  const was = stampOf(fd);
  if (take(was, to) || (from && clone(fd, from, to))) made();
  else {
    const out = openSync(to, "wx", modeOf(fd));
    try {
      made();
      for (const chunk of chunks(fd)) {
        for (let n = 0; n < chunk.length; ) n += writeSync(out, chunk, n);
      }
    } finally {
      closeSync(out);
    }
  }
  if (!was) return;
  const copy = openSync(to, "r");
  try {
    areAlike(fd, copy, was);
  } finally {
    closeSync(copy);
  }
}

/** Copies the open file `fd` to `to`, making its folders. `made` and `folders` get each it makes. `from` as in `copyOpen`. */
export function copyTo(
  fd: number,
  to: string,
  made: string[],
  folders: string[],
  from?: string,
): void {
  for (let d = dirname(to); !existsSync(d); d = dirname(d)) folders.push(d);
  mkdirSync(dirname(to), { recursive: true });
  // Before its bytes: a copy cut short by a full disk is taken away too.
  copyOpen(fd, to, () => made.push(to), from);
}

/** Copies the open file `fd` to `to`, or leaves nothing there. */
export function copyWhole(fd: number, to: string): void {
  const made: string[] = [];
  try {
    copyTo(fd, to, made, []);
  } catch (error) {
    for (const part of made) rmSync(part, { force: true });
    throw error;
  }
}
