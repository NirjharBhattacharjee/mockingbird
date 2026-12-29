import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * Takes the lock file at `lock` for this process, or returns the pid of the
 * running one that holds it. The pid is written before the lock appears (a
 * hard link fails if the name is taken), so it's never seen empty. A lock
 * whose process has gone is taken over.
 * ponytail: two pulls taking over the same stale lock at once can both win.
 */
export function takeLock(lock: string): number | undefined {
  const mine = `${lock}.${process.pid}`;
  writeFileSync(mine, String(process.pid));
  try {
    for (;;) {
      try {
        linkSync(mine, lock);
        return undefined;
      } catch (error) {
        // Taken: see who by. Anything else (a read-only folder, say) won't change by trying again.
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      let holder = 0;
      try {
        holder = Number(readFileSync(lock, "utf8"));
      } catch {
        continue; // released meanwhile: try again
      }
      if (alive(holder)) return holder;
      rmSync(lock, { force: true });
    }
  } finally {
    rmSync(mine, { force: true });
  }
}

/** Whether a process with this pid is running. */
function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it's there, run by someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Unpacks `archive` (a .zip, or a .tar.gz) into `into`, which is beside it and
 * exists. Windows has no unzip, and its own tar.exe reads zips, but not Git
 * Bash's GNU tar, often first on the PATH, which takes "D:" for a remote host.
 * tar.exe also can't open a path with non-ASCII letters in it, as a user
 * folder can have, so it runs in the folder with names that are ASCII.
 */
export function unpack(archive: string, into: string) {
  const win = process.platform === "win32";
  const argv = win
    ? [
        join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"),
        ...["-xf", basename(archive), "-C", basename(into)],
      ]
    : archive.endsWith(".zip")
      ? ["unzip", "-q", archive, "-d", into]
      : ["tar", "-xf", archive, "-C", into];
  const r = Bun.spawnSync(argv, { stderr: "pipe", cwd: win ? dirname(archive) : undefined });
  if (r.exitCode !== 0) {
    rmSync(into, { recursive: true, force: true });
    const said = r.stderr.toString().trim();
    // unzip's words for it, and tar's.
    if (/disk full|no space left/i.test(said)) {
      throw new Error(
        `The disk filled up while unpacking ${basename(archive)}. Free some space, then run this again.`,
      );
    }
    throw new Error(`couldn't unpack ${archive}: ${said}`);
  }
}
