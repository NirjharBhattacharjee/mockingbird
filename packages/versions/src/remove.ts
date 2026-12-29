import { lstatSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { join } from "node:path";

// The path goes in the environment, not the script: quotes of every kind can end a PowerShell string.
const POWERSHELL = [
  "powershell",
  "-NoProfile",
  "-Command",
  `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:MB_DIR) } | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`,
];

/**
 * Removes `path` and what's in it, never through a link. Bun's own recursive delete (1.4.2) stops
 * part way, without a word, where macOS keeps a file's details in a `._` file beside it, as on an
 * exFAT drive: that one goes with the file, and Bun takes it for the end. The rest goes one by one
 * (#1370).
 */
export function removeAll(path: string): void {
  rmSync(path, { recursive: true, force: true });
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const name of readdirSync(path)) removeAll(join(path, name));
  rmdirSync(path);
}

/**
 * Deletes a folder and everything in it. On Windows a folder something still
 * holds (an engine call, Chrome, git, a process working in it) fails with EBUSY
 * or EPERM until that lets go, so it's tried again for about five seconds
 * (`rm`'s own `maxRetries` does nothing in Bun). If it's still held, the error
 * names the processes that may be holding it.
 *
 * `scratch` is a temp folder of mockingbird's own, whose error nobody reads: one
 * that something is still writing into (ENOTEMPTY) is tried again too, and who
 * holds it isn't looked up. Not for a user's folder: on macOS one that can't be
 * removed at all fails with ENOTEMPTY, which should be said at once.
 * (`packages/motion`'s `removeFile` does this for one file, async and silent.)
 */
export async function removeDir(
  dir: string,
  remove: (dir: string) => void = removeAll,
  tries = 50,
  scratch = false,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      remove(dir);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EBUSY" && code !== "EPERM" && !(scratch && code === "ENOTEMPTY")) throw error;
      if (attempt >= tries) {
        if (scratch) throw error;
        throw new Error(`Couldn't delete ${dir}: ${(error as Error).message}\n${holders(dir)}`);
      }
      await Bun.sleep(100);
    }
  }
}

/** How long looking up who holds a folder may take. PowerShell can hang on a busy PC. */
const LOOKUP_MS = 5000;

/**
 * The processes whose command line names `dir`, on Windows: who may still hold it.
 * A lookup that fails or takes over `limit` ms is given up, so the error still comes.
 */
export function holders(
  dir: string,
  lookup: string[] | undefined = process.platform === "win32" ? POWERSHELL : undefined,
  limit = LOOKUP_MS,
): string {
  const unknown = "Something still has it open.";
  if (!lookup) return unknown;
  const found = Bun.spawnSync(lookup, {
    stdin: "ignore",
    env: { ...process.env, MB_DIR: dir },
    timeout: limit,
    killSignal: "SIGKILL",
  });
  if (!found.success) return unknown;
  const out = found.stdout.toString().trim();
  return `Still running there: ${out || "nothing with it on its command line"}`;
}
