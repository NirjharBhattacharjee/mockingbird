import { expect, test } from "bun:test";
import type { Timeline } from "@mockingbird/wire";
import { clipAt } from "../src/lib/clip-at.ts";
import { cropOf } from "../src/lib/framing.ts";

// The fourth clip starts with a 1 s transition: the third runs 1 s past its start.
const clips = [
  { id: "1", start: 0, length: 3.24 },
  { id: "2", start: 3.24, length: 3.333333333333333 },
  { id: "3", start: 6.573333333333333, length: 2.100000000000001 },
  { id: "4", start: 7.673333333333334, length: 2 },
];
const at = (time: number) => clipAt(clips, time)?.id;

test("a clip's start picks that clip, as a player reads it back a microsecond early (#860)", () => {
  for (const c of clips) {
    expect(at(c.start)).toBe(c.id);
    expect(at(Math.floor(c.start * 1e6) / 1e6)).toBe(c.id);
  }
});

test("a clip that shows a frame before or after its start is picked by that frame (#1145)", () => {
  // Clips of 0.566, 0.044 and 0.5 s at 24 frames a second, their cuts a frame early and late.
  const cuts = [
    { id: "1", start: 0, shownFrom: 0 },
    { id: "2", start: 0.566, shownFrom: 13 / 24 },
    { id: "3", start: 0.61, shownFrom: 15 / 24 },
  ];
  const on = (frame: number) => clipAt(cuts, (frame + 0.25) / 24)?.id;
  expect([12, 13, 14, 15].map(on)).toEqual(["1", "2", "2", "3"]);
});

test("in a transition it's the incoming clip, and at the video's end still the last", () => {
  expect(at(8)).toBe("4");
  expect(at(9.673333333333334)).toBe("4");
  expect(at(100)).toBe("4");
  expect(at(-1)).toBe("1");
  expect(clipAt([], 0)).toBeUndefined();
});

test("the moment held 0.001 inside a clip stays that clip's", () => {
  expect(at(6.573333333333333 - 0.001)).toBe("2");
});

test("the player frames the clip that was picked", () => {
  const tl = { clips: clips.map((c) => ({ ...c, zoom: Number(c.id) })) } as unknown as Timeline;
  const crop = (time: number) => cropOf(tl, time, 1, 1)?.w;
  expect(crop(6.573333)).toBeCloseTo(1 / 3, 5);
  expect(crop(8)).toBeCloseTo(1 / 4, 5);
});
