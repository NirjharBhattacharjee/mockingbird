import { rmSync } from "node:fs";

/**
 * Deletes a folder and everything in it. On Windows a folder something still
 * holds (an engine call, Chrome, git, a process working in it) fails with EBUSY
 * or EPERM until that lets go, and one that something is still writing into with
 * ENOTEMPTY, so it's tried again for about five seconds (`rm`'s own
 * `maxRetries` does nothing in Bun). If
 * it's still held, the error names the processes that may be holding it.
 * (`packages/motion`'s `removeFile` does this for one file, async and silent.)
 */
export async function removeDir(
  dir: string,
  remove: (dir: string) => void = (d) => rmSync(d, { recursive: true, force: true }),
  tries = 50,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      remove(dir);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY") throw error;
      if (attempt >= tries) {
        throw new Error(`Couldn't delete ${dir}: ${(error as Error).message}\n${holders(dir)}`);
      }
      await Bun.sleep(100);
    }
  }
}

/** The processes whose command line names `dir`, on Windows: who may still hold it. */
function holders(dir: string): string {
  if (process.platform !== "win32") return "Something still has it open.";
  // The path goes in the environment, not the script: quotes of every kind can end a PowerShell string.
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:MB_DIR) } | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`;
  const out = Bun.spawnSync(["powershell", "-NoProfile", "-Command", ps], {
    stdin: "ignore",
    env: { ...process.env, MB_DIR: dir },
  })
    .stdout.toString()
    .trim();
  return `Still running there: ${out || "nothing with it on its command line"}`;
}
