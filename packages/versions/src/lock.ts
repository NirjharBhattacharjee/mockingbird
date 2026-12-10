import { Database } from "bun:sqlite";
import { rmSync, statSync } from "node:fs";

/** Far longer than any git command mockingbird runs. */
const STALE_MS = 10_000;

/** Runs a process listing; throws when it can't. */
export type Ps = (cmd: string[]) => string;

const spawnPs: Ps = (cmd) => {
  const r = Bun.spawnSync(cmd, { stdin: "ignore" });
  if (r.exitCode !== 0) throw new Error(`${cmd[0]} failed`);
  return r.stdout.toString();
};

/** A background daemon never exits and never holds the index. Its path may have spaces. */
const DAEMON = /^\s*(\d+)\s+(\/((?! -).)*\/)?git fsmonitor--daemon( |$)/;

/** Whether a git process is running anywhere on this computer; true when that can't be told. */
export function gitRunning(ps: Ps = spawnPs, windows = process.platform === "win32"): boolean {
  try {
    // The program alone, so a path with a space, or a word in the arguments, can't mislead.
    const names = ps(
      windows
        ? ["tasklist", "/NH", "/FO", "CSV"]
        : ["ps", "-A", "-ww", "-o", "pid=", "-o", "comm="],
    );
    // fsmonitor is only told apart by its arguments. Windows' list has none.
    const daemons = new Set(
      (windows ? "" : ps(["ps", "-A", "-ww", "-o", "pid=", "-o", "args="]))
        .split("\n")
        .map((l) => DAEMON.exec(l)?.[1])
        .filter(Boolean),
    );
    return names.split("\n").some((l) => {
      const [, pid, path] = (windows ? /^"()([^"]*)"/ : /^\s*(\d+)\s+(.*)$/).exec(l) ?? [];
      return /^git(-[\w-]*)?(\.exe)?$/.test(path?.split("/").pop() ?? "") && !daemons.has(pid);
    });
  } catch {
    return true;
  }
}

/** Removes the index lock a killed git left behind, and says whether it did. */
export function unlock(lock: string, ps?: Ps): boolean {
  let only: Database | undefined;
  try {
    // One engine recovers at a time, or another could delete the lock a new git just took.
    // SQLite's lock goes with its process, so a killed engine can't leave it held.
    only = new Database(`${lock}.recovery`);
    only.run("BEGIN EXCLUSIVE"); // throws while another holds it
    // Stale only if it's old and no git runs: a live one could be waiting on an editor for minutes.
    if (gitRunning(ps) || Date.now() - statSync(lock).mtimeMs < STALE_MS) return false;
    rmSync(lock);
    return true;
  } catch {
    return false; // it's gone already, can't be removed, or another engine is at it
  } finally {
    only?.close();
  }
}
