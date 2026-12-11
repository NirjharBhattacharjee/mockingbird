import { expect, test } from "bun:test";
import { inBatches } from "../src/render/batch.ts";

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
