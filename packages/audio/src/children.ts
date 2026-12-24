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
 * started when `signal` aborts, or when the engine is killed outright. Gives
 * what forgets the signal and waits for a kill that's under way.
 */
export function killOnAbort(
  proc: Pick<Bun.Subprocess, "pid" | "kill" | "exited">,
  signal?: AbortSignal,
): () => Promise<void> {
  if (ownGroup(signal)) killWithEngine(proc);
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
 * Kills `proc`'s process group if this engine dies without a chance to (#827).
 * A shell waits on a pipe only the engine holds, and the pipe closes however
 * the engine ends. The shell is killed as soon as `proc` exits, because its pid
 * can be another program's after that. It's in a group of its own, out of
 * reach of a Ctrl-C and of the workspace killing the engine's group. Windows
 * needs none of this: Bun starts programs there in a job that ends with it.
 * ponytail: a wrapper's child that outlives the wrapper isn't covered, nor is
 * an engine killed in the millisecond before the shell starts.
 */
function killWithEngine(proc: Pick<Bun.Subprocess, "pid" | "exited">) {
  try {
    const script = 'read -r _; kill -s KILL -- "-$1"';
    const watcher = Bun.spawn(["/bin/sh", "-c", script, "sh", String(proc.pid)], {
      stdin: "pipe",
      stdout: "ignore",
      stderr: "ignore",
      detached: true,
    });
    void proc.exited.finally(() => watcher.kill("SIGKILL"));
  } catch {
    // No shell, or no room for one more process: the program runs unwatched.
  }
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
      .on("exit", (code) => { (globalThis as any).__mark?.(`taskkill exit ${code}`); finish(code === 0); });
  });
  if (!(await Promise.race([killed, Bun.sleep(5000).then(() => false)]))) alone();
}
