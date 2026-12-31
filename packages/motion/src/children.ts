import { AsyncLocalStorage } from "node:async_hooks";
import { killOnAbort, ownGroup, watched } from "@mockingbird/audio/children";

export { alsoMoving, killTree, Stalled } from "@mockingbird/audio/children";
export { removeFile } from "./remove.ts";

/**
 * Programs a call starts, stopped when the client cancels the call (#729).
 * The MCP server runs each tool call inside `cancellable`; a render's ffmpeg
 * and a motion page's sandboxed runner start through `spawn`, so cancelling
 * kills them, Chrome included, and the call fails and cleans up as it would
 * on any error.
 */
const calls = new AsyncLocalStorage<AbortSignal>();

/** The signal of the call this runs in, for code in a package that can't import this one. */
export const callSignal = (): AbortSignal | undefined => calls.getStore();

/** Runs `run` so that whatever it starts with `spawn` is killed when `signal` aborts. */
export const cancellable = <T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> =>
  calls.run(signal, run);

/** Every ffmpeg and ffprobe is ended if it hangs (#1393). */
const unhung = <P extends Bun.Subprocess>(proc: P, cmd: string[], options?: object): P =>
  /(^|[\\/])ff(mpeg|probe)(\.exe)?$/i.test(cmd[0] ?? "")
    ? watched(proc, cmd, (options as { cwd?: string } | undefined)?.cwd)
    : proc;

/**
 * `Bun.spawn`, but an ffmpeg or ffprobe that hangs is ended, inside a cancelled call it refuses to start, and inside a
 * call it starts a process group of its own (on POSIX) that is killed whole
 * when the call is cancelled. Only inside a call: a group of its own doesn't
 * get the terminal's Ctrl-C, which `mockingbird render` relies on.
 */
export const spawn = ((cmd: string[], options?: object) => {
  const signal = calls.getStore();
  if (!signal) return unhung(Bun.spawn(cmd, options), cmd, options);
  signal.throwIfAborted();
  const proc = Bun.spawn(cmd, { ...options, detached: ownGroup(signal) });
  const forget = killOnAbort(proc, signal);
  // The caller cleans up once it has exited. After a cancel on Windows that waits for taskkill
  // (five seconds at most), then for the files it had open: they stayed locked for up to 28 ms
  // after it was gone, in 1 cancel of 25 (#1039). On POSIX the kill has been sent already.
  const exited = proc.exited.then(async (code) => {
    await forget();
    if (signal.aborted && process.platform === "win32") await Bun.sleep(100);
    return code;
  });
  Object.defineProperty(proc, "exited", { value: exited, configurable: true });
  return unhung(proc, cmd, options);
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
