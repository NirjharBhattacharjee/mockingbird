import { expect, test } from "bun:test";
import { framesFrom } from "../src/inspect/sound-frames.ts";

/** Times a Matroska file gives frames of these lengths, in samples at `rate`, from `start` seconds. */
const stamped = (start: number, rate: number, lengths: number[]) => {
  let at = start;
  return lengths.map((n) => {
    const t = Math.round(at * 1000) / 1000;
    at += n / rate;
    return t;
  });
};
const same = (n: number) => Array.from({ length: 200 }, () => n);

test("finds where frames are from times rounded to the millisecond (#1148)", () => {
  // AAC, MP3, Opus and FLAC, each from where its encoder starts.
  for (const [start, rate, length] of [
    [-1024 / 48000, 48000, 1024],
    [1.2345, 44100, 1024],
    [-1105 / 48000, 48000, 1152],
    [0, 44100, 4608],
  ] as const) {
    const found = framesFrom(stamped(start, rate, same(length)), rate);
    expect(found?.every).toBeCloseTo(length / rate, 9);
    // Within 8 samples, and the same for every piece of a clip.
    expect(Math.abs((found?.start ?? 9) - start) * rate).toBeLessThan(8);
  }
});

test("says nothing of frames that aren't all one length, or are too few to tell", () => {
  const vorbis = Array.from({ length: 200 }, (_, i) => (i % 7 ? 1024 : 576));
  expect(framesFrom(stamped(0, 48000, vorbis), 48000)).toBeUndefined();
  expect(framesFrom(stamped(0, 48000, same(1024).slice(0, 20)), 48000)).toBeUndefined();
  expect(framesFrom([], 48000)).toBeUndefined();
  // A gap in the first seconds.
  const gap = stamped(0, 48000, same(1024)).map((t, i) => (i > 100 ? t + 0.5 : t));
  expect(framesFrom(gap, 48000)).toBeUndefined();
});
