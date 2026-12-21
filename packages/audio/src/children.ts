import { spawn } from "node:child_process";

/**
 * Killing a program with everything it started. Here because `video` and
 * `motion` need it as well as `audio`, and `audio` is the package both may
 * import (docs/STRUCTURE.md).
 */

/**
 * Whether to start a program a `signal` can cancel `detached`: on POSIX that
 * gives it a process group of its own, which `killTree` needs. Only with a
 * signal: a group of its own doesn't get the terminal's Ctrl-C, so whoever
 * holds the signal must abort it when the engine is told to stop.
 */
export const ownGroup = (signal?: AbortSignal) => !!signal && process.platform !== "win32";

/**
 * Kills `proc`, started with `detached: ownGroup(signal)`, and everything it
 * started when `signal` aborts. Gives what forgets the signal and waits for a
 * kill that's under way.
 */
export function killOnAbort(
  proc: Pick<Bun.Subprocess, "pid" | "kill">,
  signal?: AbortSignal,
): () => Promise<void> {
  let killed: Promise<void> | undefined;
  const kill = () => {
    killed = killTree(proc.pid, () => proc.kill("SIGKILL"));
  };
  signal?.addEventListener("abort", kill, { once: true });
  return async () => {
    signal?.removeEventListener("abort", kill);
    await killed;
  };
}

/**
 * Asks `proc` and everything it started to end with SIGTERM, and kills what's
 * left with SIGKILL after `graceMs`. `group` is the `detached` it was started
 * with. Without a group of its own (outside a call), only `proc` is ended on
 * POSIX: what it started shares the engine's group, which mustn't be killed,
 * and still gets the terminal's Ctrl-C. Windows has no SIGTERM, so there the
 * tree is killed at once.
 */
export async function endTree(
  proc: Pick<Bun.Subprocess, "pid" | "kill" | "exitCode" | "signalCode">,
  group: boolean,
  graceMs: number,
): Promise<void> {
  const running = () => proc.exitCode === null && proc.signalCode === null;
  if (process.platform === "win32") {
    if (running()) await killTree(proc.pid, () => proc.kill("SIGKILL"));
    return;
  }
  /** Whether anything was there to get the signal; 0 only asks. */
  const send = (signal: "SIGTERM" | "SIGKILL" | 0) => {
    if (!group) {
      if (running() && signal) proc.kill(signal);
      return running();
    }
    try {
      return process.kill(-proc.pid, signal);
    } catch {
      return false;
    }
  };
  const until = Date.now() + graceMs;
  send("SIGTERM");
  while (send(0)) {
    if (Date.now() >= until) {
      send("SIGKILL");
      return;
    }
    await Bun.sleep(20);
  }
}

/**
 * Kills `pid` and everything it started. On POSIX that's its process group,
 * so it must have been started detached. On Windows it waits for taskkill, up
 * to five seconds, so nothing still holds the files it had open (#466); if
 * taskkill fails, `alone` kills the process by itself.
 */
export async function killTree(pid: number, alone: () => void): Promise<void> {
  if (process.platform !== "win32") {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Nothing of it is left to kill.
    }
    return;
  }
  const killed = new Promise<boolean>((finish) => {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" })
      .on("error", () => finish(false))
      .on("exit", (code) => finish(code === 0));
  });
  if (!(await Promise.race([killed, Bun.sleep(5000).then(() => false)]))) alone();
}
