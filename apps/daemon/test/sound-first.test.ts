import { expect, test } from "bun:test";
import { firstAfter } from "../src/inspect/probe.ts";
import { opened, seekClips } from "../src/render/camera.ts";
import { mixGraph } from "../src/render/mix.ts";
import { inPieces } from "../src/render/pieces.ts";
import type { Shaped } from "../src/render/types.ts";

/** Sound that starts before its picture does (#879). */
const grid = { rate: 30, start: 0.7 };

test("a clip from before the picture holds its first frame for the whole frames until it", () => {
  expect(firstAfter(grid, 0)).toBeCloseTo(0.7, 6);
  // 10.5 frames before: early by the half, as a clip from between two frames is.
  expect(firstAfter(grid, 0.35)).toBeCloseTo(0.35 + 10 / 30, 6);
  expect(firstAfter(grid, 0.69)).toBeUndefined();
  expect(firstAfter(grid, 5)).toBeUndefined();
});

test("it opens the file at 0 with no seek, which would go past the sound before the picture", () => {
  const clip = { from: 0.35, to: 5, held: 0.683333 };
  expect(opened(clip)).toEqual({ from: 0, to: 5 });
  expect(seekClips("a.mp4", [clip])).toEqual(["-hwaccel", "auto", "-t", "5", "-i", "a.mp4"]);
  // Held at a frame before its start, it still opens there.
  expect(opened({ from: 5, to: 6, held: 4.9 }).from).toBeCloseTo(4.899, 6);
});

test("in pieces, only the one from before the picture holds its first frame", () => {
  const clip: Shaped = {
    from: 0,
    to: 40,
    held: 0.7,
    at: 0,
    frames: 1200,
    heard: { from: 0, to: 1200 },
  };
  const pieces = inPieces([clip], 30, () => grid);
  expect(pieces.map((p) => ("held" in p ? p.held : "none"))).toEqual([0.7, "none", "none", "none"]);
  expect(pieces.reduce((n, p) => n + (p.frames ?? 0), 0)).toBe(1200);
});

test("a sound is put on its own clock, and a looped one isn't, or its joins would be gaps", () => {
  const steps = (loop: boolean) =>
    mixGraph([{ at: 0, volume: 1, loop, duck: false }], { speech: false, length: 4, first: 1 });
  expect(steps(false).join()).toContain("aresample=async=1");
  expect(steps(true).join()).not.toContain("aresample");
});
