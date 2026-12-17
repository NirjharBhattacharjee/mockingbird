import { expect, test } from "bun:test";
import { inPieces } from "../src/render/pieces.ts";

const spans = (clips: { from: number; to: number; frames?: number }[]) =>
  clips.map((c) => [+c.from.toFixed(4), +c.to.toFixed(4), c.frames]);
const at25 = { rate: 25, start: 0 };
const cut = <C extends { from: number; to: number }>(clips: C[], grid = at25) =>
  inPieces(clips, Number(grid.rate.toFixed(3)), () => grid);

test("a long steady clip is cut half a frame before each 10 s, no piece under 5 s (#567)", () => {
  // 3 s is frame 75; the whole keeps 775 frames from there, to frame 850.
  expect(spans(cut([{ from: 3, to: 34 }]))).toEqual([
    [3, 9.98, 175],
    [9.98, 19.98, 250],
    [19.98, 34, 350],
  ]);
  // Trimming the start keeps the pieces after it, so the cache still has them.
  expect(spans(cut([{ from: 6, to: 34 }])).slice(1)).toEqual([[19.98, 34, 350]]);
  expect(spans(cut([{ from: 0, to: 12 }]))).toEqual([[0, 12, undefined]]);
});

test("each piece keeps the frames the whole clip has there, at 29.97 too", () => {
  const ntsc = { rate: 30000 / 1001, start: 0 };
  const clip: { from: number; to: number; frames?: number } = { from: 0.5, to: 124.3 };
  const pieces = cut([clip], ntsc);
  const whole = Math.ceil(0.5 * ntsc.rate) + Math.ceil((124.3 - 0.5) * ntsc.rate);
  expect(pieces.reduce((n, p) => n + (p.frames ?? 0), Math.ceil(0.5 * ntsc.rate))).toBe(whole);
  // Every cut is half way between two frames.
  for (const p of pieces.slice(1)) expect((p.from * ntsc.rate) % 1).toBeCloseTo(0.5, 6);
});

test("a clip stays whole where pieces can't have its frames", () => {
  // Its last piece would be a frame short: the whole runs on past `to` from a first frame after `from`.
  expect(cut([{ from: 0.004, to: 30.012 }])).toHaveLength(1);
  // No grid, or not at the output rate.
  expect(inPieces([{ from: 0, to: 60 }], 25, () => undefined)).toHaveLength(1);
  expect(inPieces([{ from: 0, to: 60 }], 30, () => at25)).toHaveLength(1);
});

test("a clip that would render differently in pieces stays whole", () => {
  const long = { from: 0, to: 60 };
  for (const c of [
    { ...long, speed: 2 },
    { ...long, moves: [{}] },
    { ...long, transition: { type: "fade", duration: 1 } },
    { ...long, sound: { from: 0, to: 61 } },
    { ...long, effects: [{ name: "stabilize" }] },
    { ...long, effects: [{ name: "blur", mask: { shape: "rect" } }] },
  ]) {
    expect(cut([c])).toHaveLength(1);
  }
  const graded = cut([{ ...long, effects: [{ name: "grade" }], focus: { x: 0.2, y: 0.5 } }]);
  expect(graded).toHaveLength(6);
  expect(graded[3]).toMatchObject({ from: 29.98, to: 39.98, focus: { x: 0.2, y: 0.5 } });
});
