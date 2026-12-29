import { AsyncLocalStorage } from "node:async_hooks";
import { availableParallelism } from "node:os";

const beside = new AsyncLocalStorage<number>();

/** Runs `run`, which reads `n` files side by side, so that each is decoded with `fewThreads`. */
export const sideBySide = <T>(n: number, run: () => T): T =>
  beside.run(n * (beside.getStore() ?? 1), run);

/**
 * How many threads ffmpeg decodes a file with that's one of `n` read side by side (#1363): its share
 * of the cores, from two to four. To go before its `-i`. Left to itself ffmpeg opens one for each
 * core, however many files are being read, and each holds frames of its own, 50 MB of 4K HDR: on 8
 * cores three clips took 2.2 GB at once, and 1.3 with these, as fast. More than four are hardly
 * faster, and with 32 cores a share would take as much again. A file read alone has them all, as ever.
 */
export const fewThreads = (n = beside.getStore() ?? 1) => {
  const share = Math.ceil(availableParallelism() / n);
  return n > 1 ? ["-threads", String(Math.min(4, Math.max(2, share)))] : [];
};
