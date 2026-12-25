import { expect, test } from "bun:test";
import { steady } from "../src/inspect/held.ts";
import { onRate } from "../src/inspect/probe.ts";
import { inPieces } from "../src/render/pieces.ts";
import { place } from "../src/render/place.ts";

const spans = (clips: { from: number; to: number; frames?: number }[]) =>
  clips.map((c) => [+c.from.toFixed(4), +c.to.toFixed(4), c.frames]);
type Span = { from: number; to: number; sound?: { from: number; to: number } };
const at25 = { rate: 25, start: 0 };
const cut = <C extends Span>(clips: C[], grid = at25) =>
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
  // By any part of a frame too, their sound with them.
  const last = (from: number) => ({
    ...cut([{ from, to: 34 }]).at(-1),
    at: 0,
    heard: 0,
    frames: 0,
  });
  for (const from of [3.001, 3.01, 3.02, 3.03, 3.039]) expect(last(from)).toEqual(last(3));
  // Too short to cut: it keeps the frames its pieces would have (#622).
  expect(spans(cut([{ from: 0, to: 12 }]))).toEqual([[0, 12, 300]]);
});

test("only a clip's first piece has its picture on before its sound, at a file's start too (#1152)", () => {
  // Frame 0 starts 10 ms before the clip, and frame 75 as much before the second.
  for (const from of [0.01, 3.01]) {
    const [first, ...rest] = cut([{ from, to: 34 }]) as { hush?: number }[];
    expect(first?.hush).toBeCloseTo(0.01, 6);
    expect(rest.some((p) => p.hush !== undefined)).toBe(false);
  }
  // From a little before a frame, its sound starts with it.
  expect(cut([{ from: 3.03, to: 34 }]).some((p) => "hush" in p)).toBe(false);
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

test("the last piece takes the frames left of the clip's, and the sound starts with the picture (#837)", () => {
  // 30.008 s is 750 frames, from source frame 0, the nearest (#1152).
  const pieces = cut<Span>([{ from: 0.004, to: 30.012 }]);
  expect(spans(pieces)).toEqual([
    [0, 9.98, 250],
    [9.98, 19.98, 250],
    [19.98, 30.012, 250],
  ]);
  // Each piece's sound starts on its first frame's own time, or the first's at the clip's start
  // when that's later, so nothing's lost in the middle of a word. Frame 1 is at 0.04 s.
  const heard = (from: number) =>
    cut<Span>([{ from, to: 30.012 }]).map((p) => Number(p.sound?.from.toFixed(6)));
  expect(heard(0.004)).toEqual([0.004, 10, 20]);
  expect(heard(0.036)).toEqual([0.04, 10, 20]);
  // From a frame, the sound is where one pass has it (#1091).
  expect(heard(3)).toEqual([3, 10, 20]);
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

test("from any moment on, a steady file is steady but for beside a gap (#1169)", () => {
  const film = { r_frame_rate: "24000/1001", avg_frame_rate: "24000/1001" };
  // In milliseconds, as a .mkv's are: the first one read is rounded too.
  const times = Array.from({ length: 400 }, (_, i) => Math.round((i * 1001) / 24) / 1000);
  const uneven = (from: number[]) =>
    from.slice(0, -60).flatMap((t, i) => {
      const near = from.slice(Math.max(0, i - 24), i + 30);
      return steady(near, t + 0.01, film) ? [] : [i];
    });
  expect(uneven(times)).toEqual([]);
  // One frame missing: seen in the frame before it, and until it's out of what's read.
  expect(uneven(times.toSpliced(100, 1))).toEqual(Array.from({ length: 25 }, (_, i) => 99 + i));
  // The last frame there is, or one before a gap longer than what's read.
  expect(steady(times.slice(0, 9), 0.34, film)).toBe(false);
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
