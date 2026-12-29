/** A cast somebody says the camera put in: all of it goes, whatever the film and the strength, and nothing else (docs/COLOUR_FILM.md §2). */
import { expect, test } from "bun:test";
import {
  cameraGrade,
  type Film,
  type FilmLight,
  filmGrade,
  forPeople,
  saidOf,
} from "../src/film.ts";
import { MOODS } from "../src/film-aims.ts";
import { checkGrade, GRADE_DEFAULTS, type Grade } from "../src/index.ts";
import { random } from "../src/stats.ts";

/** A grey wall falling off into shade, in a light `warm` stops off. */
function wall(warm = 0) {
  const r = random(3);
  const rgb = Float32Array.from({ length: 3000 * 3 }, (_, i) => {
    const v = 0.1 + (0.7 * Math.floor(i / 3)) / 3000 + 0.02 * r();
    return v * 2 ** (((1 - (i % 3)) * warm) / 2 / 2.4);
  });
  // The noise is the same on each channel's own pixel, so it's coloured a little, as a camera's is.
  return { rgb, width: 100, height: 30, shots: [0] };
}
const fit = (film: Film, strength: number, light: FilmLight, base: Grade = GRADE_DEFAULTS) =>
  film === "off"
    ? cameraGrade(wall(0.6), base, strength, light)
    : filmGrade(wall(0.6), base, film, strength, light);
/** The warmth and green, in stops, a grade's gains take out. */
const out = ({ gainR, gainG, gainB }: Grade) => ({
  warm: -2.4 * Math.log2(gainR / gainB),
  green: -2.4 * (Math.log2(gainG) - Math.log2(gainR * gainB) / 2),
});

test.each([
  ["crisp", 1],
  ["crisp", 0.5],
  ["natural", 0.5],
  ["warm", 0.4],
  ["moody", 0],
  ["off", 1],
  ["off", 0.5],
  ["off", 0],
] as [Film, number][])(
  "in %s at strength %d all of it goes, less the film's own warmth",
  (film, k) => {
    const { grade, took } = fit(film, k, { cast: { warm: -2, green: 0.4 } });
    const lean = film === "off" ? 0 : k * MOODS[film].warm;
    // Not what the picture reads, 0.6 stops the other way.
    expect(out(grade).warm).toBeCloseTo(-2 - lean, 2);
    expect(out(grade).green).toBeCloseTo(0.4, 2);
    expect(took.warm).toBeCloseTo(-2 - lean, 2);
  },
);

test("a camera that had it right has nothing taken out, however the light reads", () => {
  const { grade, before } = fit("crisp", 1, { cast: { warm: 0, green: 0 } });
  expect(before.light.warm).toBeGreaterThan(0.4);
  expect([grade.gainR, grade.gainG, grade.gainB]).toEqual([1, 1, 1]);
  expect(saidOf(grade)?.light).toEqual({ cast: { warm: 0, green: 0 } });
});

test("the mark holds it: a later fit, at any strength, takes out the same and no more", () => {
  const light = { cast: { warm: 1.4, green: -1 } };
  for (const film of ["warm", "off"] as const) {
    const { grade } = fit(film, 0.6, light);
    expect(checkGrade(grade)).toEqual({ ok: true, grade });
    expect(saidOf(grade)).toEqual({ film, strength: 0.6, light });
    expect(saidOf(forPeople(wall(0.6), grade, GRADE_DEFAULTS, film, 0.6))?.light).toEqual(light);
    expect(fit(film, 0.6, saidOf(grade)?.light as FilmLight, grade).grade).toEqual(grade);
  }
});

test("the marks older grades carry read as they did, and one that's broken says nothing of the light", () => {
  const light = (lamp: string) =>
    saidOf({ ...GRADE_DEFAULTS, fitted: `natural 0.8 - abc${lamp}` })?.light;
  expect(light("")).toBeUndefined();
  expect(light(" keep")).toBe("keep");
  expect(light(" 0.9,0.85,0.7")).toEqual({ white: [0.9, 0.85, 0.7] });
  expect(light(" cast:-0.4,0")).toEqual({ cast: { warm: -0.4, green: 0 } });
  for (const bad of [" cast:1", " cast:1,2,3", " cast:x,0", " 1,2"])
    expect(light(bad)).toBeUndefined();
});
