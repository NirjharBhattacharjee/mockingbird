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
  ["15 a second, a webcam's in low light", steady(15, 10), 15],
  ["16.7 a second, which is no camera's", steady(16.7, 10), 16.7],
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

/** What staging gave: frames over length. */
const average = (times: number[]) => (times.length - 1) / (Math.max(...times) - Math.min(...times));

/** Frames ±`by` of a frame off their places, `share` of them missing, twenty times over. */
const cameras = (fps: number, seconds: number, by: number, share: number) =>
  Array.from({ length: 20 }, (_, i) =>
    dropped(wobbly(steady(fps, seconds), by / fps, chance(i + 1)), share, chance(i + 50)),
  );

test("a camera staging had the rate of keeps it, and one that drops frames has a nearer one", () => {
  const worse: string[] = [];
  const [ours, theirs]: [number[], number[]] = [[], []];
  for (const fps of [7.5, 10, 15, 24, 25, 28.3, 30000 / 1001, 30, 50, 60]) {
    for (const seconds of [5, 60]) {
      for (const by of [0.05, 0.12, 0.18, 0.2, 0.3]) {
        for (const share of [0, 0.02, 0.05, 0.125]) {
          for (const times of cameras(fps, seconds, by, share)) {
            const off = (rate = 0) => Math.abs(rate / fps - 1);
            const [got, was] = [off(runningAt(times)), off(average(times))];
            // Right to 2%. A usual rate can be a tenth of a percent from its own: 29.97 for 30.
            if (was < 0.02 && got > was + 0.0011) {
              worse.push(`${fps} fps, ${seconds} s, ±${by}, ${share} missing: ${got} for ${was}`);
            }
            if (was >= 0.02) {
              ours.push(got);
              theirs.push(was);
            }
          }
        }
      }
    }
  }
  expect(worse).toEqual([]);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  expect(mean(theirs)).toBeGreaterThan(0.05);
  expect(mean(ours)).toBeLessThan(0.005);
}, 30_000);

test.each([0.3, 1, 5, 20])("a stall of %d s and a burst of frames after it leave 30", (stall) => {
  const burst = Array.from({ length: 12 }, (_, i) => 60 + stall + i * 0.005);
  const after = steady(30, 10).map((t) => 60.1 + stall + t);
  expect(runningAt([...steady(30, 60), ...burst, ...after])).toBeCloseTo(30, 6);
  // In one that drops frames too, where its fastest frames are what says its rate.
  const drops = dropped([...steady(30, 60), ...after], 0.35);
  expect(runningAt([...drops, ...burst])).toBeCloseTo(30, 6);
});
