import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gradePixel, parseCube } from "../packages/grade/src/bake.ts";
import { type FilmLight, filmGrade } from "../packages/grade/src/film.ts";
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
const face = (i: number) => (i >= 0.8 * room.length ? 1 : 0);

const LUTS = join(import.meta.dir, "../plugin/skills/color-grade/luts");
const through = (px: V3[], g: Partial<Grade>) => {
  const all = { ...GRADE_DEFAULTS, ...g };
  const look = all.look && parseCube(readFileSync(join(LUTS, `${all.look}.cube`), "utf8"));
  return px.map((c) => gradePixel(c, all, look || undefined));
};
/** The camera was set wrong here, which only somebody who sees the picture can say: `white`. */
const film = (px: V3[], light: FilmLight = "white") => {
  const s = { rgb: Float32Array.from(px.flat()), width: px.length, height: 1, shots: [0] };
  return through(px, filmGrade(s, undefined, "natural", 1, light).grade);
};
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

  test("each face is judged on its own: one cut in two fails beside one that isn't", () => {
    // Two people, the second in shade. Pooled, the first's shaded side falls between them and is never looked at.
    const [lit, shade]: [V3, V3] = [
      [0.62, 0.45, 0.4],
      [0.3, 0.22, 0.19],
    ];
    const people = [lit, shade].flatMap((c) =>
      Array.from({ length: 400 }, (_, i) => c.map((v) => v * (0.8 + (0.4 * i) / 400)) as V3),
    );
    const who = (i: number) => (i < 400 ? 1 : 2);
    const turned = people.map((c, i) => (i < 200 ? ([c[0], c[1], c[2] * 1.5] as V3) : c));
    const check = (after: V3[]) =>
      gradeChecks(people, after, who).find((c) => c.name === "one face, one colour")?.ok;
    expect([check(people), check(turned)]).toEqual([true, false]);
  });

  test("a face check needs a face", () => {
    const skin = gradeChecks(room, room, () => 0).find((c) => c.name === "skin");
    expect(skin?.ok).toBeUndefined();
  });

  test("a filter takes out none of a camera fault, a grade some", () => {
    const green = room.map(([a, b, c]) => [a * 0.92, b * 1.05, c * 0.92] as V3);
    const filter = (px: V3[]) => through(px, { look: "teal-orange" });
    expect(recovered(room, green, filter)).toBeLessThan(0.15);
    expect(recovered(room, green, (px) => film(px, "auto"))).toBeGreaterThan(0.15);
    expect(recovered(room, green, film)).toBeGreaterThan(0.4);
  });
});
