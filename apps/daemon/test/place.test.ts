import { expect, test } from "bun:test";
import { timeline } from "../src/render/camera.ts";
import { framesOf, onCuts, place, placed } from "../src/render/place.ts";
import type { Shaped } from "../src/render/types.ts";

/** `n` clips whose lengths are anything, to the millisecond, as cuts at word edges are. */
const random = (n: number): Shaped[] => {
  let x = 7;
  const next = () => {
    x = (x * 48271) % 2147483647;
    return x / 2147483647;
  };
  return Array.from({ length: n }, () => {
    const from = Math.round(next() * 20_000) / 1000;
    return { from, to: Math.round((from + 0.2 + next() * 0.3) * 1000) / 1000 };
  });
};

test("each cut is on the frame nearest its time, however many come before it (#837)", () => {
  for (const fps of [24, 25, 29.97, 30]) {
    const clips = random(400).map((c, i) => ({
      ...c,
      ...(i % 7 === 3 && { speed: 1.5 }),
      ...(i % 9 === 4 && { transition: { type: "fade", duration: 0.1 } }),
    }));
    const { starts, length } = timeline(clips);
    const cut = place(clips, fps);
    for (const [i, c] of cut.entries()) {
      expect(Math.abs(c.at - (starts[i] as number) * fps)).toBeLessThanOrEqual(0.5 + 1e-5);
      expect(c.frames).toBeGreaterThan(0);
      // Its sound is its picture's, and no gap or overlap comes before it but a transition's.
      expect(c.heard).toEqual({ from: c.at, to: c.at + c.frames });
      const before = cut[i - 1];
      const over = before ? before.at + before.frames - c.at : 0;
      if (c.transition) expect(Math.abs(over - 0.1 * fps)).toBeLessThanOrEqual(1);
      else expect(over).toBe(0);
    }
    expect(Math.abs(framesOf(cut) - length * fps)).toBeLessThanOrEqual(0.5 + 1e-5);
  }
});

test("a J or L cut's sound meets on its own frame, and a part of an edit keeps its places", () => {
  // The second clip's sound starts 0.1 s early, the third's 0.2 s late.
  const cut = place(
    [
      { from: 0, to: 1, sound: { from: 0, to: 0.9 } },
      { from: 5, to: 6, sound: { from: 4.9, to: 6.2 } },
      { from: 8, to: 9, sound: { from: 8.2, to: 9 } },
    ],
    30,
  );
  expect(cut.map((c) => c.heard)).toEqual([
    { from: 0, to: 27 },
    { from: 27, to: 66 },
    { from: 66, to: 90 },
  ]);
  const part = cut.slice(1);
  expect(placed(part, 30)).toBe(part);
  expect(framesOf(part)).toBe(60);
});

test("a clip a frame long to the millisecond keeps its frame", () => {
  const cut = place([{ from: 0, to: 1.01 }, ...Array(30).fill({ from: 2, to: 2.033 })], 30);
  expect(cut.every((c) => c.frames >= 1)).toBe(true);
  expect(framesOf(cut)).toBe(60);
});

test("a layer that starts or ends on a cut does so on the cut's frame (#837)", () => {
  // The cut's at 10.4833 s, frame 314.5; a project says 10.483, which alone is frame 314.
  const cut = place(
    [
      { from: 0, to: 314.5 / 30 },
      { from: 20, to: 25 },
    ],
    30,
  );
  expect(cut[1]?.at).toBe(315);
  const on = onCuts(cut, 30);
  expect(on({ from: 9, to: 10.483 })).toEqual({ from: 9, to: 10.5 });
  expect(on({ from: 10.483, to: 11 })).toEqual({ from: 10.5, to: 11 });
  // Off a cut, it's the nearest frame.
  expect(on({ from: 3.01, to: 3.02 })).toEqual({ from: 3, to: 91 / 30 });
});
