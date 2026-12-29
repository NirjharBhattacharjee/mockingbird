import { expect, test } from "bun:test";
import { gradePixel } from "../src/bake.ts";
import { lightOf } from "../src/film-read.ts";
import { GRADE_DEFAULTS, type Grade } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { unrolled } from "../src/pixel.ts";
import { rolloffOf } from "../src/rolloff.ts";

const grade = (g: Partial<Grade>): Grade => ({ ...GRADE_DEFAULTS, ...g });
const camera = rolloffOf(1) as NonNullable<ReturnType<typeof rolloffOf>>;
const LEVELS = Array.from({ length: 101 }, (_, i) => i / 100);
/** A grey at display level `v` as a camera `warm` stops off makes it, under its own roll-off. */
const cast = (v: number, warm: number): V3 =>
  [warm / 2, 0, -warm / 2].map((s) => Math.min(1, camera.on(camera.off(v) * 2 ** (s / 2.4)))) as V3;
const warmth = (c: V3) => lightOf(c).warm;

test("the roll-off undoes itself, never turns back, and there's none at 0", () => {
  for (const v of LEVELS) expect(camera.on(camera.off(v))).toBeCloseTo(v, 9);
  for (const v of LEVELS.slice(1)) {
    expect(camera.on(v)).toBeGreaterThan(camera.on(v - 0.01));
    expect(camera.off(v)).toBeGreaterThan(camera.off(v - 0.01));
  }
  expect(rolloffOf(0)).toBeUndefined();
});

// The shares measured on surfaces of 12 clips no one graded (docs/COLOUR_FILM.md).
test.each([
  [0.5, 1],
  [0.725, 0.94],
  [0.775, 0.88],
  [0.825, 0.78],
  [0.875, 0.74],
  [0.92, 0.6],
  [0.955, 0.49],
  [0.978, 0.44],
])("where the brightest channel is at %p, %p of a cast shows", (top, share) => {
  // A grey whose blue comes out at `top` in a camera 0.8 stops too blue.
  const c = cast(camera.on(camera.off(top) * 2 ** (-0.4 / 2.4)), -0.8);
  expect(c[2]).toBeCloseTo(top, 6);
  expect(Math.abs(warmth(c) / -0.8 - share)).toBeLessThan(0.08);
});

test("a cast taken out under the roll-off leaves the mid tones and near white both neutral", () => {
  const [bare, held] = [grade({ temperature: 80 }), grade({ temperature: 80, rolloff: 1 })];
  for (const v of [0.2, 0.45, 0.6, 0.75, 0.85, 0.9])
    expect(Math.abs(warmth(gradePixel(cast(v, -0.8), held)))).toBeLessThan(0.03);
  // Without it the same setting is right in the mid tones, and turns a white wall orange.
  expect(Math.abs(warmth(gradePixel(cast(0.45, -0.8), bare)))).toBeLessThan(0.03);
  expect(warmth(gradePixel(cast(0.9, -0.8), bare))).toBeGreaterThan(0.25);
});

test("a white isn't taken past neutral, whatever comes out of the rest", () => {
  for (const [temperature, tint] of [
    [95, 0],
    [-95, 0],
    [0, 50],
    [60, -40],
  ] as const) {
    const cloud = gradePixel([1, 1, 1], grade({ temperature, tint, rolloff: 1 }));
    for (const v of cloud) expect(v).toBeCloseTo(1, 6);
    // A mid grey moves as far as it was asked to.
    const grey = lightOf(gradePixel([0.45, 0.45, 0.45], grade({ temperature, tint, rolloff: 1 })));
    expect(grey.warm).toBeCloseTo(temperature / 100, 2);
    expect(grey.green).toBeCloseTo(-tint / 200, 2);
  }
  // A camera that flattens more than most left this wall 0.15 stops blue out of 0.8: it comes out white, not cream.
  const wall = gradePixel([0.92, 0.94, 0.96], grade({ temperature: 80, rolloff: 1 }));
  expect(Math.abs(warmth(wall))).toBeLessThan(0.12);
  // A sheet still blue once the cast is out was blue, and one the move takes toward neutral has all of it.
  const sheet = (rolloff: number) =>
    gradePixel([0.82, 0.9, 1], grade({ temperature: 30, rolloff }));
  expect(warmth(sheet(1))).toBeLessThan(-0.3);
  // Pale isn't white: a yellow wall has a dark channel, and keeps what it's given.
  const yellow = gradePixel([1, 0.95, 0.7], grade({ temperature: 60, rolloff: 1 }));
  expect(warmth(yellow)).toBeGreaterThan(warmth([1, 0.95, 0.7]) + 0.1);
});

test("light pulled down leaves burnt white a white, and lifted, the brightest tones stay apart", () => {
  const down = (rolloff: number) => gradePixel([1, 1, 1], grade({ exposure: -1.2, rolloff }))[0];
  expect(down(0)).toBeCloseTo(2 ** -0.5, 2);
  expect(down(1)).toBeGreaterThan(0.82);
  const up = (v: number, rolloff: number) =>
    gradePixel([v, v, v], grade({ exposure: 1, rolloff }))[0];
  expect([up(0.78, 0), up(0.9, 0)]).toEqual([1, 1]);
  expect(up(0.9, 1) - up(0.78, 1)).toBeGreaterThan(0.04);
  expect(up(0.4, 1)).toBeCloseTo(up(0.4, 0), 9);
});

test("alone it does nothing, and a log input has its own", () => {
  const c: V3 = [0.93, 0.8, 0.62];
  expect(gradePixel(c, grade({ rolloff: 1 }))).toEqual(c);
  const log = { input: "slog3", temperature: 40, exposure: 0.5 } as const;
  expect(gradePixel(c, grade({ ...log, rolloff: 1 }))).toEqual(gradePixel(c, grade(log)));
});

test("a reading taken back out of the curve is what takes the cast out, off a camera's white and off log", () => {
  const seen = cast(0.88, -0.8);
  expect(warmth(seen)).toBeGreaterThan(-0.6);
  expect(warmth(seen.map(unrolled("rec709")) as V3)).toBeCloseTo(-0.8, 6);
  const log: V3 = [0.75, 0.74, 0.7];
  const shown = gradePixel(log, grade({ input: "slog3" }));
  expect(Math.max(...shown)).toBeWithin(0.85, 0.95);
  const left = ({ warm, green }: ReturnType<typeof lightOf>) =>
    lightOf(gradePixel(log, grade({ input: "slog3", temperature: -100 * warm, tint: 200 * green })))
      .warm;
  expect(left(lightOf(shown.map(unrolled("slog3")) as V3))).toBeCloseTo(0, 6);
  expect(left(lightOf(shown))).toBeGreaterThan(0.1);
});
