import { expect, test } from "bun:test";
import { runningAt } from "../src/inspect/rate.ts";

/** Numbers from 0 to 1, the same on every run. */
const chance = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const steady = (fps: number, seconds: number) =>
  Array.from({ length: Math.round(fps * seconds) }, (_, i) => i / fps);
/** `times` up to `by` seconds either side of their places. */
const wobbly = (times: number[], by: number, r = chance(7)) =>
  times.map((t) => t + (r() * 2 - 1) * by);
/** `times` with a `share` of them missing. */
const dropped = (times: number[], share: number, r = chance(3)) => times.filter(() => r() >= share);
/** 40 s that move for the first two seconds of every ten, and hold still for the rest. */
const still = (fps: number) =>
  [0, 10, 20, 30].flatMap((s) => [...steady(fps, 2), 3.3, 4.9, 7].map((t) => t + s));

test.each([
  ["a recording that's still most of the time", still(30), 30],
  ["the same at 60", still(60), 60],
  ["the same at 120, which is more than a player shows", still(120), 60],
  ["one with its times in milliseconds", still(30).map((t) => Math.round(t * 1000) / 1000), 30],
  [
    "one that shows a frame a second but for the last two",
    [...steady(1, 300), ...steady(30, 2).map((t) => t + 300)],
    30,
  ],
  ["a phone's 29.97, 3 ms either side", wobbly(steady(30000 / 1001, 20), 0.003), 30000 / 1001],
  [
    "a phone's 30 that turns 24 in the dark",
    [...steady(30, 8), ...steady(24, 8).map((t) => t + 8)],
    30,
  ],
  ["a webcam that drops one frame in eight", dropped(steady(30, 30), 0.125), 30],
  [
    "one that drops nearly half, off their places",
    wobbly(dropped(steady(30, 30), 0.45), 0.004),
    30,
  ],
  [
    "slow motion at 240, on a phone's 1/600 s clock",
    steady(240, 4).map((t) => Math.round(t * 600) / 600),
    240,
  ],
  ["slow motion at 120 with frames missing", dropped(steady(120, 4), 0.03), 120],
  ["one with every third frame missing", steady(30, 10).filter((_, i) => i % 3), 30],
  ["film", steady(24000 / 1001, 10), 24000 / 1001],
  ["PAL", steady(25, 4), 25],
  ["59.94", steady(60000 / 1001, 10), 60000 / 1001],
  ["a frame a second", steady(1, 20), 1],
  [
    "frames that came late and all at once",
    [
      ...steady(30, 5),
      ...Array.from({ length: 40 }, (_, i) => 6 + i / 2000),
      ...steady(30, 5).map((t) => t + 7),
    ],
    30,
  ],
  ["15 a second, which isn't one of film's or video's", steady(15, 10), 15],
])("the rate of %s", (_, times, rate) => {
  expect(runningAt(times)?.toFixed(3)).toBe(rate.toFixed(3));
  // Frames come in the order they're decoded in.
  expect(runningAt(times.toReversed())?.toFixed(3)).toBe(rate.toFixed(3));
});

test("a file with a handful of frames has none", () => {
  expect(runningAt([])).toBeUndefined();
  expect(runningAt([0, 0.5])).toBeUndefined();
  expect(runningAt([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])).toBeUndefined();
});
