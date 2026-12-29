import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

/**
 * Clearing the working folders a stopped job left (#1359). It deletes, so what
 * can't be told to be mockingbird's and unused is left.
 */

export const DAY = 86_400_000;

/**
 * Removes up to `most` of the folders in `dir` that `ageOf` gives an age to, by
 * name, once neither the folder nor anything directly in it has changed for that
 * long. A long render writes into a file without changing its folder's time, so
 * the files are looked at too. Never through a link. It never throws: one that
 * can't be read or removed is left, and the rest go on. Returns how many went.
 */
export async function clearStale(
  dir: string,
  ageOf: (name: string) => number | undefined,
  most = Number.POSITIVE_INFINITY,
): Promise<number> {
  let gone = 0;
  let names: string[];
  try {
    // Not opendir, which holds the thread ten times as long at 200,000 entries.
    names = await readdir(dir);
  } catch {
    return gone;
  }
  for (const name of names) {
    if (gone >= most) break;
    const age = ageOf(name);
    if (age === undefined) continue;
    const folder = join(dir, name);
    try {
      if (!(await unused(folder, Date.now() - age))) continue;
      await rm(folder, { recursive: true, force: true }); // a link in it goes, not what it points at
      gone++;
    } catch {
      // Gone since, another account's, or a file in it that's still open (Windows).
    }
  }
  return gone;
}

/** Whether `folder` is a folder of this account's with nothing changed in it since `since`. */
async function unused(folder: string, since: number): Promise<boolean> {
  const s = await lstat(folder);
  // A file or a link under such a name isn't one mockingbird made.
  if (!s.isDirectory() || s.mtimeMs > since) return false;
  if (process.getuid && s.uid !== process.getuid()) return false; // a shared /tmp
  for (const name of await readdir(folder)) {
    if ((await lstat(join(folder, name))).mtimeMs > since) return false;
  }
  return true;
}

/** The hidden folders a job makes beside the file it writes, on the same disk so the move is a rename. */
export const BESIDE = /^\.mockingbird-(mix|music|sheet|normalize)-[A-Za-z0-9]{6}$/;

/** Clears what stopped jobs left in `dir`, before the next one makes its own there. Only ever `dir`: the disk is never searched. */
export const clearBeside = (dir: string) =>
  clearStale(dir, (name) => (BESIDE.test(name) ? 2 * DAY : undefined));
