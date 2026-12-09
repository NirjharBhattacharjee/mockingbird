import { chmodSync, lstatSync, renameSync, rmSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import type { LibraryKind } from "@mockingbird/wire";
import { folderOf } from "./library.ts";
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
    console.error(`mockingbird: ${(error as Error).stack}`);
    throw new Refuse(409, `${name} couldn't be ${doing}. It may be open in another app.`);
  }
}

/**
 * Removes the library file at `here`: only a copy mockingbird made, which it
 * left read-only, or a link, never the file it points at. Any other file is
 * the user's own, and may be their only copy.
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

/** Renames the library file at `here` to `given`, a name from the user. False when it's the same name. */
export function rename(here: string, name: string, given: unknown): boolean {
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
  const there = lstatSync(join(dirname(here), to), { throwIfNoEntry: false });
  // On a disk that ignores case, "Take.mp4" is this same file.
  if (there && there.ino !== lstatSync(here).ino) {
    throw new Refuse(409, `There's already a file called ${to}. Pick another name.`);
  }
  // ponytail: a file made at `to` between the check and the rename is replaced. Only this
  // person's own processes write here; use link-then-unlink if that ever matters.
  tried(name, "renamed", () => renameSync(here, join(dirname(here), to)));
  return true;
}
