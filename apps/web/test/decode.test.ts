import { expect, test } from "bun:test";
import { type Follows, fixFor, learn } from "../src/components/colour/decode.ts";

/**
 * The live view's correction (#639) with a calibration result put in: CI's
 * pinned Chrome can't show a browser that follows a file's tags, so these
 * check the matrix against an independent YUV read instead.
 */

/** YUV code values to RGB 0..1, read full or video range with Kr and Kb. */
const read = ([y, u, v]: number[], full: boolean, kr: number, kb: number) => {
  const [Y, Pb, Pr] = full
    ? [y / 255, (u - 128) / 255, (v - 128) / 255]
    : [(y - 16) / 219, (u - 128) / 224, (v - 128) / 224];
  const r = Y + 2 * (1 - kr) * Pr;
  const b = Y + 2 * (1 - kb) * Pb;
  return [r, (Y - kr * r - kb * b) / (1 - kr - kb), b];
};
const BT709 = [0.2126, 0.0722] as const;
const BT601 = [0.299, 0.114] as const;
const fix = (m: number[], c: number[]) =>
  [0, 1, 2].map(
    (r) =>
      (m[r] as number) * (c[0] as number) +
      (m[4 + r] as number) * (c[1] as number) +
      (m[8 + r] as number) * (c[2] as number) +
      (m[12 + r] as number),
  );
const ALL = { range: true, matrix: true };
const NONE = { range: false, matrix: false };
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const SAFARI: Follows = { stream: ALL, box: ALL };
const PINNED: Follows = { stream: NONE, box: ALL };
// Mid colours, none clipped by any of the reads.
const SAMPLES = [
  [120, 128, 128],
  [90, 110, 150],
  [150, 140, 120],
  [60, 128, 140],
];
const near = (a: number[], b: number[]) => {
  for (const [i, x] of a.entries()) expect(x).toBeCloseTo(b[i] as number, 4);
};

test("a browser that follows a full-range tag on a log file is turned back to video range", () => {
  const m = fixFor(SAFARI, { range: "pc", matrix: "bt709", boxed: false }, "slog3");
  for (const s of SAMPLES) near(fix(m, read(s, true, ...BT709)), read(s, false, ...BT709));
});

test("a BT.601 file is read as BT.601 for Rec.709, by the engine too (#1080), and as BT.709 for log", () => {
  const tags = { range: "tv", matrix: "smpte170m", boxed: false } as const;
  near(fixFor(SAFARI, tags, "rec709"), IDENTITY);
  const [blind, log] = [fixFor(PINNED, tags, "rec709"), fixFor(SAFARI, tags, "slog3")];
  for (const s of SAMPLES) {
    near(fix(blind, read(s, false, ...BT709)), read(s, false, ...BT601));
    near(fix(log, read(s, false, ...BT601)), read(s, false, ...BT709));
  }
});

test("Rec.709 tagged full range is read full by the engine: a browser that doesn't follows is widened", () => {
  const m = fixFor(PINNED, { range: "pc", matrix: "bt709", boxed: false }, "rec709");
  for (const s of SAMPLES) near(fix(m, read(s, false, ...BT709)), read(s, true, ...BT709));
  near(fixFor(SAFARI, { range: "pc", matrix: "bt709", boxed: false }, "rec709"), IDENTITY);
});

test("where the tags are picks what the browser is taken to follow", () => {
  const log = (boxed: boolean) =>
    fixFor(PINNED, { range: "pc", matrix: "smpte170m", boxed }, "slog3");
  near(log(false), IDENTITY);
  const m = log(true);
  for (const s of SAMPLES) near(fix(m, read(s, true, ...BT601)), read(s, false, ...BT709));
});

test("a browser that follows nothing, or a file with no odd tags, is drawn as it was", () => {
  const none: Follows = { stream: NONE, box: NONE };
  near(fixFor(none, { range: "pc", matrix: "smpte170m", boxed: true }, "slog3"), IDENTITY);
  near(fixFor(SAFARI, { range: "tv", matrix: "bt709", boxed: true }, "rec709"), IDENTITY);
  near(fixFor(SAFARI, { range: "tv", matrix: "", boxed: false }, "slog3"), IDENTITY);
});

test("a calibration clip's colour says which read the browser made", () => {
  const clip = [150, 170, 170];
  const rgb = (full: boolean, k: readonly [number, number]) =>
    read(clip, full, ...k).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
  expect(learn(rgb(false, BT709))).toEqual(NONE);
  expect(learn(rgb(false, BT601))).toEqual({ range: false, matrix: true });
  expect(learn(rgb(true, BT709))).toEqual({ range: true, matrix: false });
  expect(learn(rgb(true, BT601))).toEqual(ALL);
  // Off by a couple of levels still counts; a colour none of the reads gives, or no frame, is nothing.
  expect(learn(rgb(true, BT601).map((v) => v + 2))).toEqual(ALL);
  expect(learn([0, 0, 0])).toEqual(NONE);
  expect(learn(undefined)).toEqual(NONE);
});
