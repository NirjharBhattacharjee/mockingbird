import { expect, test } from "bun:test";
import { batches, CLIPS_PER_PASS, inBatches, together } from "../src/render/batch.ts";

test("inBatches runs at most n at once, each item once with its index (#328)", async () => {
  let running = 0;
  let peak = 0;
  const seen: number[] = [];
  await inBatches(
    Array.from({ length: 60 }, (_, i) => i),
    8,
    async (item, index) => {
      expect(index).toBe(item);
      running++;
      peak = Math.max(peak, running);
      await Bun.sleep(1);
      seen.push(item);
      running--;
    },
  );
  expect(peak).toBe(8);
  expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 60 }, (_, i) => i));
});

const N = CLIPS_PER_PASS;
/** `n` clips, those at `joined` coming in with a transition. */
const cut = (n: number, joined: (i: number) => boolean = () => false) =>
  Array.from({ length: n }, (_, i) =>
    joined(i)
      ? { from: 0, to: 1, transition: { type: "fade", duration: 0.1 } }
      : { from: 0, to: 1 },
  );

test("batches without transitions are as many clips as one pass opens", () => {
  expect(batches(cut(N))).toEqual([[0, N]]);
  expect(batches(cut(2 * N + 5))).toEqual([
    [0, N],
    [N, 2 * N],
    [2 * N, 2 * N + 5],
  ]);
});

test("a batch never ends where a transition joins two clips (#740)", () => {
  expect(batches(cut(N + 20, (i) => i === 60))).toEqual([
    [0, N],
    [N, N + 20],
  ]);
  // Transitions into the three clips at the seam move it to before them.
  expect(batches(cut(N + 20, (i) => i >= N - 2 && i <= N))).toEqual([
    [0, N - 3],
    [N - 3, N + 20],
  ]);
});

test("more clips in a row than one pass opens, all joined, are one batch (#740, #901)", () => {
  expect(batches(cut(N + 1, (i) => i > 1))).toEqual([
    [0, 1],
    [1, N + 1],
  ]);
  expect(batches(cut(N + 1, (i) => i > 0))).toEqual([[0, N + 1]]);
  expect(batches(cut(N + 30, (i) => i > 5 && i !== N + 20))).toEqual([
    [0, 5],
    [5, N + 20],
    [N + 20, N + 30],
  ]);
});

test("that many in one pass are refused by name only when the computer hasn't the room (#901)", async () => {
  const fails = (said: string) => async () => {
    throw new Error(`ffmpeg couldn't render clips 6-120 of a.mp4: ${said}`);
  };
  for (const said of [
    "Error while opening decoder: Resource temporarily unavailable",
    "Error opening input: Too many open files",
    "Error reinitializing filters! Cannot allocate memory",
    "it was stopped, most likely because this computer ran out of memory.",
  ]) {
    await expect(together(5, N + 20, fails(said))).rejects.toThrow(
      `Clips 6 to ${N + 20} are all joined by transitions, ${N + 15} in a row, and this computer hasn't the memory or open files to render that many at once. Take the transition off at least one of them.`,
    );
    // The same from a pass that isn't too long, or anything else wrong, is ffmpeg's to say.
    await expect(together(0, N, fails(said))).rejects.toThrow("ffmpeg couldn't render");
  }
  // Fewer can be more than there's memory for (#1356).
  await expect(together(5, 9, fails("Cannot allocate memory"), true)).rejects.toThrow(
    "Clips 6 to 9 are all joined by transitions, 4 in a row",
  );
  await expect(together(5, N + 20, fails("No space left on device"))).rejects.toThrow("No space");
});
