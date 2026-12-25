import {
  chmodSync,
  linkSync,
  lstatSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { oneFile } from "@mockingbird/versions";
import type { LibraryKind } from "@mockingbird/wire";
import { folderOf, NO_HARD_LINKS } from "./library.ts";
import { plainText, Refuse } from "./runs.ts";

/** Removing and renaming a library file (#409), once it's known to be one the library holds. */

/** A Windows device name, which no file can have there, with or without an ending. */
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/**
 * Refuses when the project's `footage/` or `assets/`, or the kind's own
 * folder, is a link: what's in it is somewhere else, the user's own.
 */
export function ownFolder(dir: string, kind: LibraryKind, name: string): void {
  const parts = folderOf(kind).split(/[/\\]/);
  for (let n = 1; n <= parts.length; n++) {
    if (lstatSync(join(dir, ...parts.slice(0, n)), { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Refuse(
        409,
        `${name} is in a folder kept outside this project, so it isn't changed here.`,
      );
    }
  }
}

/** Runs `fs`, turning what the disk refuses into a sentence that names the file, never its path. */
function tried(name: string, doing: string, fs: () => void): void {
  try {
    fs();
  } catch (error) {
    if (error instanceof Refuse) throw error;
    console.error(`mockingbird: ${(error as Error).stack}`);
    throw new Refuse(409, `${name} couldn't be ${doing}. It may be open in another app.`);
  }
}

/**
 * Removes the library file at `here`: only a read-only file, as every copy
 * mockingbird makes is, or a link, never the file it points at. A file left
 * writable was put there some other way, and may be the user's only copy.
 */
export function remove(here: string, name: string): void {
  const s = lstatSync(here);
  // Node gives a read-only file on Windows mode 0o444 too, so the write bit says it there as well.
  if (!s.isSymbolicLink() && s.mode & 0o200) {
    throw new Refuse(409, `${name} may be your only copy, so it isn't removed here.`);
  }
  tried(name, "removed", () => {
    // A link is left as it is: chmod would change its file.
    if (s.isSymbolicLink()) return rmSync(here);
    chmodSync(here, 0o644); // read-only, which Windows won't delete
    try {
      rmSync(here);
    } catch (error) {
      chmodSync(here, 0o444); // still mockingbird's copy, for the next try
      throw error;
    }
  });
}

/** A name with its letter case and its accents' encoding set aside, as a disk may. */
const spelling = (name: string) => name.normalize("NFC").toLowerCase();

/** Renames the library file at `here` to `given`, a name from the user. Its new name, or false when it's the same name. */
export function rename(
  here: string,
  name: string,
  given: unknown,
  fs = { lstatSync, renameSync },
): string | false {
  let to = typeof given === "string" ? plainText(given).trim() : "";
  const ending = extname(name);
  if (to && extname(to).toLowerCase() !== ending.toLowerCase()) to += ending;
  // One plain file name, never a path, a hidden file or a name Windows keeps for itself.
  if (
    !to ||
    to.length > 200 ||
    to.startsWith(".") ||
    /[/\\:*?"<>|]/.test(to) ||
    RESERVED.test(to)
  ) {
    throw new Refuse(400, "That name can't be used. Pick another one.");
  }
  if (to === name) return false;
  const dest = join(dirname(here), to);
  const there = fs.lstatSync(dest, { throwIfNoEntry: false });
  // On a disk that ignores case, "Take.mp4" is this same file: only its spelling changes. The
  // names are compared too, so a hard link under another name is taken, not renamed over.
  if (spelling(to) === spelling(name) && there && oneFile(dest, here)) {
    tried(name, "renamed", () => fs.renameSync(here, dest));
    return to;
  }
  if (there) throw taken(dest);
  tried(name, "renamed", () => move(here, dest));
  return to;
}

const taken = (dest: string) =>
  new Refuse(409, `There's already a file called ${basename(dest)}. Pick another name.`);

/**
 * Moves the file at `here` to `dest`, never over anything there: a file made
 * at `dest` since it was last looked at is refused, not replaced. A link is
 * moved as a link; a hard link would be of the file it points at.
 */
export function move(here: string, dest: string, chmod = chmodSync): void {
  const s = lstatSync(here);
  try {
    if (s.isSymbolicLink()) symlinkSync(readlinkSync(here), dest);
    else linkSync(here, dest);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    if (code === "EEXIST") throw taken(dest);
    // A disk with no hard links (FAT, exFAT), or Windows without the right to make a link.
    if (!NO_HARD_LINKS.includes(code)) throw error;
    // ponytail: here a file made at `dest` between this look and the rename is replaced.
    if (lstatSync(dest, { throwIfNoEntry: false })) throw taken(dest);
    renameSync(here, dest);
    return;
  }
  try {
    unlink(here, dest, s.isSymbolicLink() ? undefined : s.mode, chmod);
  } catch (error) {
    // Only while the file is still at its old name: otherwise `dest` is its last one.
    if (lstatSync(here, { throwIfNoEntry: false })) unlinkSync(dest);
    throw error;
  }
}

/**
 * Takes away the old name `here` of a file also at `dest`. Windows won't for
 * a read-only file, so there it's made writable first, then given back its mode.
 */
function unlink(
  here: string,
  dest: string,
  mode: number | undefined,
  chmod: typeof chmodSync,
): void {
  if (process.platform !== "win32" || mode === undefined) {
    unlinkSync(here);
    return;
  }
  chmod(here, 0o644);
  try {
    unlinkSync(here);
  } finally {
    // The move is done by now, so a mode that won't come back is logged, not thrown.
    try {
      chmod(dest, mode);
    } catch (error) {
      console.error(`mockingbird: ${(error as Error).stack}`);
    }
  }
}
