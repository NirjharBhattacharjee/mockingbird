import { describe, expect, test } from "bun:test";
import { pieces } from "../src/render/copy.ts";

describe("pieces", () => {
  const keys = () => [0, 60, 120, 180];
  const all = () => true;
  const parts = (clips: { from: number; to: number }[], can = all) =>
    pieces(clips, 30, keys, can).map(({ a, b, copy }) => [a, b, copy]);

  test("copies the whole groups inside a clip and encodes the frames either side", () => {
    expect(parts([{ from: 1, to: 5 }])).toEqual([
      [30, 60, false],
      [60, 120, true],
      [120, 150, false],
    ]);
  });

  test("a clip on keyframes is copied whole", () => {
    expect(parts([{ from: 2, to: 6 }])).toEqual([[60, 180, true]]);
  });

  test("a clip with no whole group inside, or that can't be copied, is encoded", () => {
    expect(parts([{ from: 2.1, to: 3.9 }])).toEqual([[63, 117, false]]);
    expect(parts([{ from: 1, to: 5 }], () => false)).toEqual([[30, 150, false]]);
  });

  test("clips are cut to whole frames", () => {
    expect(parts([{ from: 1.99, to: 4.01 }])).toEqual([[60, 120, true]]);
  });
});
