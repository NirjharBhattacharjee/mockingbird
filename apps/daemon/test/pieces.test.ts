import { expect, test } from "bun:test";
import { onRate } from "../src/inspect/probe.ts";
import { inPieces } from "../src/render/pieces.ts";
import { place } from "../src/render/place.ts";

const spans = (clips: { from: number; to: number; frames?: number }[]) =>
  clips.map((c) => [+c.from.toFixed(4), +c.to.toFixed(4), c.frames]);
type Span = { from: number; to: number; hush?: number };
const at25 = { rate: 25, start: 0 };
const cut = <C extends { from: number; to: number; hush?: number }>(clips: C[], grid = at25) =>
  inPieces(place(clips, Number(grid.rate.toFixed(3))), Number(grid.rate.toFixed(3)), () => grid);

test("a long steady clip is cut half a frame before each 10 s, no piece under 5 s (#567)", () => {
  // 3 s is frame 75; the whole keeps 775 frames from there, to frame 850.
  expect(spans(cut([{ from: 3, to: 34 }]))).toEqual([
    [2.98, 9.98, 175],
    [9.98, 19.98, 250],
    [19.98, 34, 350],
  ]);
  // Trimming the start keeps the pieces after it, so the cache still has them.
  expect(spans(cut([{ from: 6, to: 34 }])).slice(1)).toEqual([[19.98, 34, 350]]);
  // By a quarter of a frame too, their sound with them.
  const last = (from: number) => ({ ...cut([{ from, to: 34 }]).at(-1), at: 0, heard: 0 });
  expect({ ...last(3.03), frames: 0 }).toEqual({ ...last(3), frames: 0 });
  // Too short to cut: it keeps the frames its pieces would have (#622).
  expect(spans(cut([{ from: 0, to: 12 }]))).toEqual([[0, 12, 300]]);
});

test("each piece keeps the frames the whole clip has there, at 29.97 too", () => {
  const ntsc = { rate: 30000 / 1001, start: 0 };
  const clip: { from: number; to: number; frames?: number } = { from: 0.5, to: 124.3 };
  const pieces = cut([clip], ntsc);
  expect(pieces.reduce((n, p) => n + p.frames, 0)).toBe(Math.round((124.3 - 0.5) * ntsc.rate));
  // One after another, each where the one before ends.
  for (const [i, p] of pieces.entries()) {
    const before = pieces[i - 1];
    expect(p.at).toBe(before ? before.at + before.frames : 0);
  }
  // Every cut is half way between two frames.
  for (const p of pieces.slice(1)) expect((p.from * ntsc.rate) % 1).toBeCloseTo(0.5, 6);
});

test("the last piece takes the frames left of the clip's, and the first makes up the sound (#837)", () => {
  // 30.008 s is 750 frames, from source frame 1.
  const pieces = cut<Span>([{ from: 0.004, to: 30.012 }]);
  expect(spans(pieces)).toEqual([
    [0.02, 9.98, 249],
    [9.98, 19.98, 250],
    [19.98, 30.012, 251],
  ]);
  // 249 frames are 9.96 s, and its sound up to frame 249's time is 9.956 s: 4 ms of silence comes first.
  // The ones after it have as much sound as picture, so nothing's added or lost in the middle of a word.
  expect(pieces[0]?.hush).toBeCloseTo(0.004, 6);
  expect(pieces[1]).not.toHaveProperty("hush");
  expect(pieces[2]).not.toHaveProperty("hush");
  // From just before a frame, its sound is longer than its picture: as much of its start is left out.
  expect(cut<Span>([{ from: 0.036, to: 30 }])[0]?.hush).toBeCloseTo(-0.004, 6);
  // From a frame, each cut is where one pass has it, and there's nothing to make up (#1091).
  const on = cut<Span & { sound?: Span }>([{ from: 3, to: 30 }]);
  expect(on[0]).not.toHaveProperty("hush");
  expect(on.map((p) => p.sound?.from)).toEqual([3, 10, 20]);
});

test("a picture on a steady rate to the millisecond is on it; one with a frame missing or a tick off isn't (#622, #851)", () => {
  const at30 = Array.from({ length: 300 }, (_, i) => i / 30);
  // In milliseconds, as a WebM's are, in packet order.
  const ms = at30.map((t) => Math.round(t * 1000) / 1000);
  expect(onRate([ms[1] as number, ms[0] as number, ...ms.slice(2)], 30)).toBe(true);
  // A phone's: some frames 1/600 s late.
  expect(
    onRate(
      at30.map((t, i) => (i % 5 < 2 ? t + 1 / 600 : t)),
      30,
    ),
  ).toBe(false);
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

test("off a grid, a clip is cut on its own output frames, each piece to open at the frame held there (#1036)", () => {
  const off = (from: number, to: number) =>
    inPieces(place([{ from, to, held: from - 0.01 }], 30), 30, () => undefined);
  const pieces = off(3.417, 34);
  expect(spans(pieces)).toEqual([
    [3.417, 9.9837, 197],
    [9.9837, 19.9837, 300],
    [19.9837, 34, 420],
  ]);
  // The first opens where the clip does; the others' held frames are read when they're drawn.
  expect(pieces.every((p) => "held" in p)).toBe(true);
  expect(pieces.map((p) => p.held?.toFixed(3) ?? "unread")).toEqual(["3.407", "unread", "unread"]);
  // A start trimmed by whole frames keeps the cuts, to the last digit.
  expect(off(5.417, 34).at(-1)?.from).toBe(pieces.at(-1)?.from as number);
  // With no frame held at its start, there's nothing to time the pieces from.
  expect(inPieces([{ from: 0, to: 60, held: undefined }], 30, () => undefined)).toHaveLength(1);
});

test("a clip of a proxy on a grid is cut as its held frame says, or on the grid with none (#1036)", () => {
  const on = (held: number | undefined, from = 0.017) =>
    inPieces(place([{ from, to: 30, held }], 30), 30, () => ({ rate: 30, start: 0 }));
  // Held, as from the source off a grid: on its own output frames.
  const pieces = on(0.001);
  expect(pieces.map((p) => p.from)).toEqual([0.017, 9.983667, 19.983667]);
  expect(pieces.map((p) => p.held ?? "unread")).toEqual([0.001, "unread", "unread"]);
  expect(pieces.every((p) => "held" in p)).toBe(true);
  // None held: half a frame before each cut, and none is to be read.
  const plain = on(undefined);
  expect(plain.slice(1).map((p) => p.from.toFixed(3))).toEqual(["9.983", "19.983"]);
  expect(plain.some((p) => "held" in p)).toBe(false);
});

test("a clip from before its picture stays whole (#1036)", () => {
  const late = (held: number) =>
    inPieces([{ from: 0, to: 60, frames: 1800, held }], 30, () => undefined);
  expect(late(0.3)).toHaveLength(1);
  // A phone's first frame can be a tick late, but not half a frame (#1091).
  expect(late(0.016)).toHaveLength(6);
  expect(late(0.017)).toHaveLength(1);
  // On a grid too, from more than a frame before it.
  expect(cut([{ from: 0, to: 60 }], { rate: 25, start: 0.8 })).toHaveLength(1);
  expect(cut([{ from: 0, to: 60 }], { rate: 25, start: 0.02 })).toHaveLength(6);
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

test("a clip stays whole when a J cut after it takes all of its last piece's sound (#845)", () => {
  // At 25 a second, from 0 to 15 s: pieces of 10 and 5 s. The next clip's sound starts 5 s early.
  const clips = [
    { from: 0, to: 15 },
    { from: 26, to: 29, sound: { from: 21, to: 29 } },
  ];
  expect(cut(clips)).toHaveLength(2);
  // 4 s early leaves its last piece a second of sound.
  expect(cut([clips[0] as Span, { from: 26, to: 29, sound: { from: 22, to: 29 } }])).toHaveLength(
    3,
  );
});
