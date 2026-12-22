import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gradePixel, parseCube } from "../packages/grade/src/bake.ts";
import { filmGrade } from "../packages/grade/src/film.ts";
import { GRADE_DEFAULTS, type Grade } from "../packages/grade/src/index.ts";
import type { V3 } from "../packages/grade/src/inputs.ts";
import { random } from "../packages/grade/src/stats.ts";
import { gradeChecks, passes, recovered } from "./grade-checks.ts";

/**
 * An ungraded room, made up: flat and a little pink, as a camera leaves it,
 * with a face lit from one side. The bench checks the bars on a real film
 * (`bun run bench:grade`); this only checks that each planted fault trips its
 * own check.
 */
const r = random(3);
const AREAS: [V3, number][] = [
  [[0.25, 0.23, 0.24], 0.25],
  [[0.42, 0.39, 0.4], 0.35],
  [[0.68, 0.65, 0.66], 0.12],
  [[0.2, 0.3, 0.5], 0.08],
  [[0.62, 0.45, 0.4], 0.2],
];
const room: V3[] = AREAS.flatMap(([c, share], area) =>
  Array.from({ length: 4000 * share }, () => {
    const k = area === 4 ? 0.45 + 0.85 * r() : 0.85 + 0.3 * r();
    return c.map((v) => v * k) as V3;
  }),
);
const face = (i: number) => i >= 0.8 * room.length;

const LUTS = join(import.meta.dir, "../plugin/skills/color-grade/luts");
const through = (px: V3[], g: Partial<Grade>) => {
  const all = { ...GRADE_DEFAULTS, ...g };
  const look = all.look && parseCube(readFileSync(join(LUTS, `${all.look}.cube`), "utf8"));
  return px.map((c) => gradePixel(c, all, look || undefined));
};
const film = (px: V3[]) =>
  through(
    px,
    filmGrade({ rgb: Float32Array.from(px.flat()), width: px.length, height: 1, shots: [0] }).grade,
  );
const failed = (after: V3[]) =>
  gradeChecks(room, after, face)
    .filter((c) => c.ok === false)
    .map((c) => c.name);

describe("the grade checks", () => {
  test("a film grade passes both scores", () => {
    expect(failed(film(room))).toEqual([]);
  });

  test("the picture as it came is correct and not good", () => {
    const checks = gradeChecks(room, room, face);
    expect(passes(checks, "good")).toBe(false);
  });

  test.each([
    ["crushing", { contrast: 2, blacks: -100 }],
    ["clipping", { exposure: 1.5 }],
    ["exposure", { exposure: -2 }],
    ["skin", { tint: 60 }],
    ["one face, one colour", { shadowB: -0.12, highB: 0.12 }],
    ["tint of blacks and whites", { shadowA: 0.08 }],
    ["colour kept", { saturation: 0.3 }],
    ["blacks", { look: "faded" }],
    ["contrast", { contrast: 0.6 }],
    ["colour density", { saturation: 2.2 }],
  ] as [string, Partial<Grade>][])("%s fails on a grade that gets it wrong", (name, g) => {
    expect(failed(through(room, g))).toContain(name);
  });

  test("no look passes laid on by itself", () => {
    for (const look of ["clean", "punchy", "warm-film", "teal-orange", "faded"] as const) {
      const checks = gradeChecks(room, through(room, { look }), face);
      expect([look, passes(checks, "correct") && passes(checks, "good")]).toEqual([look, false]);
    }
  });

  test("a face check needs a face", () => {
    const skin = gradeChecks(room, room, () => false).find((c) => c.name === "skin");
    expect(skin?.ok).toBeUndefined();
  });

  test("a filter takes out none of a camera fault, a grade some", () => {
    const green = room.map(([a, b, c]) => [a * 0.92, b * 1.05, c * 0.92] as V3);
    const filter = (px: V3[]) => through(px, { look: "teal-orange" });
    expect(recovered(room, green, filter)).toBeLessThan(0.15);
    expect(recovered(room, green, film)).toBeGreaterThan(0.3);
  });
});
