import { expect, test } from "bun:test";
import { inPieces } from "../src/render/pieces.ts";

const spans = (clips: { from: number; to: number }[]) => clips.map((c) => [c.from, c.to]);

test("a long steady clip is cut on the source's 10 s grid, no piece under 5 s (#567)", () => {
  expect(spans(inPieces([{ from: 3, to: 34 }]))).toEqual([
    [3, 10],
    [10, 20],
    [20, 34],
  ]);
  // Trimming the start keeps the pieces after it, so the cache still has them.
  expect(spans(inPieces([{ from: 6, to: 34 }]))).toEqual([
    [6, 20],
    [20, 34],
  ]);
  expect(spans(inPieces([{ from: 0, to: 12 }]))).toEqual([[0, 12]]);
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
    expect(inPieces([c])).toHaveLength(1);
  }
  const graded = inPieces([{ ...long, effects: [{ name: "grade" }], focus: { x: 0.2, y: 0.5 } }]);
  expect(graded).toHaveLength(6);
  expect(graded[3]).toMatchObject({ from: 30, to: 40, focus: { x: 0.2, y: 0.5 } });
});
