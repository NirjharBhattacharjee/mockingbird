import { expect, test } from "bun:test";
import { early, tempo } from "../src/tempo.ts";

test("tempo chains preserve large and small requested rates", () => {
  for (const speed of [0.25, 0.5, 1.5, 4, 20, 64]) {
    const steps = tempo(speed)
      .split(",")
      .filter((s) => s.startsWith("atempo="))
      .map((s) => Number(s.split("=")[1]));
    for (const step of steps) {
      expect(step).toBeGreaterThanOrEqual(0.5);
      expect(step).toBeLessThanOrEqual(2);
    }
    expect(steps.reduce((a, b) => a * b, 1)).toBeCloseTo(speed, 5);
  }
  for (const speed of [0, -1, Infinity, NaN]) expect(() => tempo(speed)).toThrow("positive");
});

test("a slowed sound needs some in front for each step, a faster one none (#1251)", () => {
  expect([0.25, 0.5, 0.8, 1, 1.5, 4, 0].map((s) => Math.round(early(s) * 48_000))).toEqual([
    768, 512, 512, 0, 0, 0, 0,
  ]);
  expect(tempo(1)).toBe("anull");
});
