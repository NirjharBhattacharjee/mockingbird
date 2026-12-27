import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { chunks } from "./bytes.ts";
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

/**
 * Copies the open file `fd` to `to`, which mustn't be there, not even as a link. `made` hears once it is.
 * The copy can be written, whatever the file could: Windows won't remove a read-only one (#989).
 */
function copyOpen(fd: number, to: string, made: () => void): void {
  const out = openSync(to, "wx", (fstatSync(fd).mode & 0o777) | 0o200);
  try {
    made();
    for (const chunk of chunks(fd)) {
      for (let n = 0; n < chunk.length; ) n += writeSync(out, chunk, n);
    }
  } finally {
    closeSync(out);
  }
}

/** Copies the open file `fd` to `to`, making its folders. `made` and `folders` get each it makes. */
export function copyTo(fd: number, to: string, made: string[], folders: string[]): void {
  for (let d = dirname(to); !existsSync(d); d = dirname(d)) folders.push(d);
  mkdirSync(dirname(to), { recursive: true });
  // Before its bytes: a copy cut short by a full disk is taken away too.
  copyOpen(fd, to, () => made.push(to));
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
