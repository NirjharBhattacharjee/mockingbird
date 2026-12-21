import { killOnAbort, ownGroup } from "@mockingbird/audio/children";

const PROCESS_MS = 90_000;
const KILL_MS = 2_000;

export async function runBoundedProcess(
  argv: string[],
  deadline: number,
  maxBytes = 64 * 1024 * 1024,
  stderrOutput = false,
  processMs = PROCESS_MS,
  signal?: AbortSignal,
): Promise<Buffer> {
  signal?.throwIfAborted();
  const left = Math.min(processMs, deadline - Date.now());
  if (left <= 0) throw new Error(`${argv[0]} ran out of time.`);
  const proc = (() => {
    try {
      return Bun.spawn(argv, {
        stdout: "pipe",
        stderr: "pipe",
        stdin: "ignore",
        detached: ownGroup(signal),
      });
    } catch {
      throw new Error(`${argv[0]} is unavailable. Install it locally and try again.`);
    }
  })();
  // SIGTERM, then SIGKILL if the child ignores it, so a stuck ffmpeg or
  // tesseract can't hold the call open.
  let killer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    proc.kill();
    killer ??= setTimeout(() => proc.kill("SIGKILL"), KILL_MS);
  };
  proc.exited.finally(() => clearTimeout(killer));
  // A cancel kills the program and all it started at once. A grandchild that got away can
  // hold the pipes open, so then it stops reading them rather than waiting for their end.
  const killed = killOnAbort(proc, signal);
  const readers: { cancel(): Promise<void> }[] = [];
  const onAbort = async () => {
    await killed();
    for (const r of readers) r.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, left);
  const read = async (stream: ReadableStream<Uint8Array>, limit: number) => {
    const reader = stream.getReader();
    readers.push(reader);
    const parts: Buffer[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        stop();
        throw new Error(
          `${argv[0]} printed more than ${maxBytes / 1024 / 1024} MB, the inspection limit.`,
        );
      }
      parts.push(Buffer.from(value));
    }
    return Buffer.concat(parts);
  };
  const outPromise = read(proc.stdout, maxBytes);
  const errPromise = read(proc.stderr, 1024 * 1024);
  try {
    const [out, err, code] = await Promise.all([outPromise, errPromise, proc.exited]);
    signal?.throwIfAborted();
    if (timedOut) throw new Error(`${argv[0]} timed out during screen inspection.`);
    if (code !== 0)
      throw new Error(
        `${argv[0]} failed: ${err.toString().trim().split("\n").slice(-2).join(" ").slice(0, 500)}`,
      );
    return stderrOutput ? err : out;
  } catch (error) {
    // The whole tree first: on Windows taskkill can't find it once its parent is dead.
    if (signal?.aborted) await killed();
    stop();
    await Promise.allSettled([outPromise, errPromise, proc.exited]);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    await killed();
  }
}
