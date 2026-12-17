import { expect, test } from "bun:test";
import { frameOn } from "../src/lib/keys.ts";

test("a step is one frame at the timeline's rate, and 1/30 s when it has none (#569)", () => {
  // 60 fps: 1/60 s on, from the frame the player is on.
  expect(frameOn(1, 60, 1)).toBeCloseTo(1 + 1 / 60, 9);
  expect(frameOn(1, 60, -1)).toBeCloseTo(1 - 1 / 60, 9);
  // 24 fps: a whole frame, not 1/30 s, which is less than one.
  expect(frameOn(1, 24, 1)).toBeCloseTo(1 + 1 / 24, 9);
  // Between frames, it steps from the nearest one, so two steps land on frames.
  expect(frameOn(1.01, 24, 1)).toBeCloseTo(1 + 1 / 24, 9);
  expect(frameOn(1, undefined, 1)).toBeCloseTo(1 + 1 / 30, 9);
  expect(frameOn(1, 0, 1)).toBeCloseTo(1 + 1 / 30, 9);
});
