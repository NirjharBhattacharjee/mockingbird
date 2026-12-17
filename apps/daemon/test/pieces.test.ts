import { expect, test } from "bun:test";
import { onRate } from "../src/inspect/probe.ts";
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
  // Too short to cut: it keeps the frames its pieces would have (#622).
  expect(spans(cut([{ from: 0, to: 12 }]))).toEqual([[0, 12, 300]]);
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

test("a last piece a frame short of the whole's reads on past `to` (#622)", () => {
  // The whole runs on past `to` from a first frame after `from`: frames 1 to 751, to 30.04 s.
  const pieces = cut([{ from: 0.004, to: 30.012 }]);
  expect(spans(pieces)).toEqual([
    [0.004, 9.98, 249],
    [9.98, 19.98, 250],
    [19.98, 30.012, 252],
  ]);
  const last = pieces[2] as { spare?: number };
  // Read to half a frame before frame 752, which the whole doesn't keep.
  expect(30.012 + (last.spare ?? 0)).toBeCloseTo(30.06, 6);
  expect(pieces[1]).not.toHaveProperty("spare");
});

test("a picture on a steady rate but for a tick here and there is on it; one with a frame missing isn't (#622)", () => {
  const at30 = Array.from({ length: 300 }, (_, i) => i / 30);
  // A phone's: some frames 1/600 s late, a few more, in packet order.
  const late = at30.map((t, i) => (i % 5 < 2 ? t + 1 / 600 : t));
  expect(onRate([late[1] as number, late[0] as number, ...late.slice(2)], 30)).toBe(true);
  expect(onRate(at30.toSpliced(150, 1), 30)).toBe(false);
  expect(onRate([...at30, 5 / 30 + 1 / 600], 30)).toBe(false);
  expect(
    onRate(
      at30.map((t, i) => (i === 7 ? t + 0.3 / 30 : t)),
      30,
    ),
  ).toBe(false);
  expect(onRate([0], 30)).toBe(false);
});

test("a clip stays whole where pieces can't have its frames", () => {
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
