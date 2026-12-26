import { endTree, killOnAbort, ownGroup } from "@mockingbird/audio/children";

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
  const group = ownGroup(signal);
  const proc = (() => {
    try {
      return Bun.spawn(argv, {
        stdout: "pipe",
        stderr: "pipe",
        stdin: "ignore",
        detached: group,
      });
    } catch {
      throw new Error(`${argv[0]} is unavailable. Install it locally and try again.`);
    }
  })();
  // A grandchild that got away can hold the pipes open, so once the program is
  // stopped it stops reading them rather than waiting for their end.
  const readers: { cancel(): Promise<void> }[] = [];
  const letGo = () => {
    for (const r of readers) r.cancel().catch(() => {});
  };
  // SIGTERM, then SIGKILL if it's ignored, so a stuck ffmpeg or tesseract
  // can't hold the call open.
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= endTree(proc, group, KILL_MS).then(letGo);
    return stopping;
  };
  // A cancel kills the program and all it started at once.
  const killed = killOnAbort(proc, signal);
  const onAbort = async () => {
    await killed();
    letGo();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void stop();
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
        await stop();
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
    await stop();
    await Promise.allSettled([outPromise, errPromise, proc.exited]);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    await killed();
  }
}
