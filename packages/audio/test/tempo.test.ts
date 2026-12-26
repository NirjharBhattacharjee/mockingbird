import { expect, test } from "bun:test";
import { tempo } from "../src/tempo.ts";

test("each step gets a quarter of atempo's window more in front, or its sound is early (#1251)", () => {
  const front = (speed: number) => Number(tempo(speed).match(/atrim=end=([\d.]+)/)?.[1]);
  expect(front(2)).toBeCloseTo(512 / 48_000, 5);
  // The second step's comes after the first has made it half as long, or twice.
  expect(front(4)).toBeCloseTo((512 / 48_000) * 3, 5);
  expect(front(0.25)).toBeCloseTo((512 / 48_000) * 1.5, 5);
});

test("tempo chains preserve large and small requested rates", () => {
  for (const speed of [0.25, 0.5, 1.5, 4, 20, 64]) {
    const steps = tempo(speed)
      .match(/atempo=[\d.]+/g)
      ?.map((s) => Number(s.split("=")[1])) as number[];
    for (const step of steps) {
      expect(step).toBeGreaterThanOrEqual(0.5);
      expect(step).toBeLessThanOrEqual(2);
    }
    expect(steps.reduce((a, b) => a * b, 1)).toBeCloseTo(speed, 5);
  }
  expect(tempo(1)).toBe("anull");
  for (const speed of [0, -1, Infinity, NaN]) expect(() => tempo(speed)).toThrow("positive");
});
