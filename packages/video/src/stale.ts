import { lstat, readdir, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";

/**
 * Clearing the working folders a stopped job left (#1359). It deletes, so what
 * can't be told to be mockingbird's and unused is left.
 */

export const DAY = 86_400_000;

/**
 * Removes up to `most` of the folders in `dir` that `ageOf` gives an age to, by
 * name, once neither the folder nor anything in it, however deep, has changed for
 * that long. A long render writes into a file without changing its folder's time,
 * and a draft's is in a folder of its own in the draft's. Never through a link. It
 * never throws: one that can't be read or removed is left, and the rest go on.
 * Returns how many went.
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
      const s = await lstat(folder);
      // A file or a link under such a name isn't one mockingbird made.
      if (!s.isDirectory()) continue;
      if (process.getuid && s.uid !== process.getuid()) continue; // a shared /tmp
      if (!(await unused(folder, Date.now() - age))) continue;
      await removeTree(folder);
      gone++;
    } catch {
      // Gone since, another account's, or a file in it that's still open (Windows).
    }
  }
  return gone;
}

/** Whether nothing at `path` or in it has changed since `since`. A link is looked at, not followed. */
async function unused(path: string, since: number): Promise<boolean> {
  const s = await lstat(path);
  // Some disks keep no times and say 0: then nobody knows, and it stays.
  if (!(s.mtimeMs > 0) || s.mtimeMs > since) return false;
  if (!s.isDirectory()) return true;
  for (const name of await readdir(path)) {
    if (!(await unused(join(path, name), since))) return false;
  }
  return true;
}

const unlessGone = (error: NodeJS.ErrnoException): undefined => {
  if (error.code !== "ENOENT") throw error;
};

/**
 * Removes `path` and what's in it, never through a link: a still's folder has one to the thread's
 * own assets. One by one, because `rm`'s own way (Bun 1.4.2) stops part way, without a word, where
 * macOS keeps a file's details in a `._` file beside it, as on an exFAT drive: that goes with the file.
 */
export async function removeTree(path: string): Promise<void> {
  const s = await lstat(path).catch(unlessGone);
  if (!s) return;
  if (s.isDirectory()) {
    const names = (await readdir(path).catch(unlessGone)) ?? [];
    for (const name of names) await removeTree(join(path, name));
    return rmdir(path).catch(unlessGone);
  }
  // A junction, a link to a folder on Windows, can want `rmdir`.
  await unlink(path).catch((e) => (s.isSymbolicLink() ? rmdir(path) : unlessGone(e)));
}

/** The hidden folders a job makes beside the file it writes, on the same disk so the move is a rename. */
export const BESIDE = /^\.mockingbird-(mix|music|sheet|normalize)-[A-Za-z0-9]{6}$/;

/** Clears what stopped jobs left in `dir`, before the next one makes its own there. Only ever `dir`: the disk is never searched. */
export const clearBeside = (dir: string) =>
  clearStale(dir, (name) => (BESIDE.test(name) ? 2 * DAY : undefined));
