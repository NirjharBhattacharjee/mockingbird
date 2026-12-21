import { AsyncLocalStorage } from "node:async_hooks";
import { killOnAbort, ownGroup } from "@mockingbird/audio/children";

export { killTree } from "@mockingbird/audio/children";

/**
 * Programs a call starts, stopped when the client cancels the call (#729).
 * The MCP server runs each tool call inside `cancellable`; a render's ffmpeg
 * and a motion page's sandboxed runner start through `spawn`, so cancelling
 * kills them, Chrome included, and the call fails and cleans up as it would
 * on any error. Outside a call, `spawn` is `Bun.spawn`.
 */
const calls = new AsyncLocalStorage<AbortSignal>();

/** The signal of the call this runs in, for code in a package that can't import this one. */
export const callSignal = (): AbortSignal | undefined => calls.getStore();

/** Runs `run` so that whatever it starts with `spawn` is killed when `signal` aborts. */
export const cancellable = <T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> =>
  calls.run(signal, run);

/**
 * `Bun.spawn`, but inside a cancelled call it refuses to start, and inside a
 * call it starts a process group of its own (on POSIX) that is killed whole
 * when the call is cancelled. Only inside a call: a group of its own doesn't
 * get the terminal's Ctrl-C, which `mockingbird render` relies on.
 */
export const spawn = ((cmd: string[], options?: object) => {
  const signal = calls.getStore();
  if (!signal) return Bun.spawn(cmd, options);
  signal.throwIfAborted();
  const proc = Bun.spawn(cmd, { ...options, detached: ownGroup(signal) });
  // ponytail: an abort listener can't be awaited, so on Windows the call's
  // cleanup may start while taskkill (up to five seconds) is still ending the
  // tree, and a file it held can outlive the cleanup. On POSIX the kill is
  // synchronous. Upgrade: hand the kill to the call so it waits for it.
  const forget = killOnAbort(proc, signal);
  void proc.exited.finally(forget);
  return proc;
}) as typeof Bun.spawn;

/**
 * Runs `stop` when the call this runs in is cancelled, for a program started
 * some other way than `spawn`, such as Chrome through `node:child_process`.
 * Gives what forgets it; outside a call it does nothing. A call cancelled
 * already runs `stop` at once.
 */
export function onCancel(stop: () => void): () => void {
  const signal = calls.getStore();
  if (!signal) return () => {};
  if (signal.aborted) {
    stop();
    return () => {};
  }
  signal.addEventListener("abort", stop, { once: true });
  return () => signal.removeEventListener("abort", stop);
}
