import { describe, expect, test } from "bun:test";
import { gradePixel } from "../src/bake.ts";
import { displayToOklab, luma, toLch } from "../src/colour.ts";
import { FILM_MOODS, filmGrade, type Mood } from "../src/film.ts";
import { checkGrade, GRADE_DEFAULTS, type Grade } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { random } from "../src/stats.ts";
import { asLog, pristine, SKIN_TONES } from "./scenes.ts";

/** A picture of flat areas, each a colour and its share, with a little light and shade over them. */
function picture(...areas: [V3, number][]) {
  const r = random(7);
  const px: V3[] = areas.flatMap(([c, share]) =>
    Array.from({ length: Math.round(4000 * share) }, () => {
      const k = 0.8 + 0.4 * r();
      return c.map((v) => Math.min(1, v * k)) as V3;
    }),
  );
  return { rgb: Float32Array.from(px.flat()), width: px.length, height: 1, shots: [0] };
}
const grey = (v: number): V3 => [v, v, v];
const [LIGHT, , , DARK] = SKIN_TONES as [V3, V3, V3, V3];
const look = (g: Grade, c: V3) => gradePixel(c, { ...g });
const hue = (c: V3) => toLch(displayToOklab(c))[2];
const chroma = (c: V3) => toLch(displayToOklab(c))[1];

/** A room by day: dark furniture, a wall, a window. */
const ROOM: [V3, number][] = [
  [grey(0.12), 0.25],
  [grey(0.4), 0.4],
  [grey(0.85), 0.15],
];

describe("a film grade keeps the scene (docs/COLOUR_FILM.md)", () => {
  test("night stays dark, and its lamps bright", () => {
    const { grade, after } = filmGrade(picture([grey(0.05), 0.9], [[0.9, 0.8, 0.6], 0.1]));
    expect(after.q[3]).toBeLessThan(0.08);
    expect(luma(look(grade, [0.9, 0.8, 0.6]))).toBeGreaterThan(0.7);
  });

  test("a bright sky isn't pulled down to grey", () => {
    const sky: V3 = [0.86, 0.92, 0.97];
    const { grade } = filmGrade(picture([sky, 0.5], [grey(0.3), 0.3], [grey(0.1), 0.2]));
    expect(luma(look(grade, sky))).toBeGreaterThan(0.93 * luma(sky));
  });

  test("a sky keeps its clouds white: a curve steep up there colours their edges", () => {
    // Most of the picture in a narrow, bright band, as a noon sky is.
    const flat: [V3, number][] = [
      [grey(0.07), 0.06],
      [grey(0.5), 0.2],
      [[0.8, 0.83, 0.87], 0.34],
      [grey(0.86), 0.2],
      [grey(0.92), 0.18],
      [grey(0.94), 0.02],
    ];
    const px = flat.flatMap(([c, share]) => Array.from({ length: 4000 * share }, () => c));
    const s = { rgb: Float32Array.from(px.flat()), width: px.length, height: 1, shots: [0] };
    const { grade } = filmGrade(s);
    const steps = [0.8, 0.84, 0.88, 0.92].map((v) => luma(look(grade, grey(v))));
    for (const [i, v] of steps.slice(1).entries())
      expect((v - (steps[i] as number)) / 0.04).toBeLessThan(1.4);
  });

  test.each(FILM_MOODS)("a shot with nothing dark in it stays bright (%s)", (mood) => {
    const sky = filmGrade(
      picture([[0.72, 0.76, 0.8], 0.6], [[0.8, 0.8, 0.8], 0.4]),
      undefined,
      mood,
    );
    expect(sky.before.q[0]).toBeGreaterThan(0.55);
    expect(sky.after.q[3]).toBeGreaterThan(0.75 * (sky.before.q[3] as number));
  });

  test("a black backdrop stays black, and what's in front of it isn't washed out", () => {
    const s = picture([grey(0.02), 0.75], [LIGHT, 0.12], [[0.2, 0.3, 0.6], 0.13]);
    const { grade } = filmGrade(s);
    expect(luma(look(grade, grey(0.02)))).toBeLessThan(0.03);
    expect(luma(look(grade, LIGHT))).toBeLessThan(1.15 * luma(LIGHT));
  });

  test.each([0.02, 0.03, 0.045, 0.06])("a white room with %d of it dark stays white", (share) => {
    const white = grey(0.92);
    for (const face of [0, 0.08]) {
      const s = picture([white, 1 - share - face], [grey(0.08), share], [LIGHT, face]);
      const { grade } = filmGrade(s);
      expect(luma(look(grade, white))).toBeGreaterThan(0.9 * luma(white));
    }
  });

  test("night with no lamp in it stays night: its blacks never go up", () => {
    const s = picture([grey(0.02), 0.4], [grey(0.08), 0.4], [grey(0.25), 0.2]);
    const { grade, before, after } = filmGrade(s);
    for (const i of [0, 1]) expect(after.q[i]).toBeLessThan((before.q[i] as number) + 0.003);
    expect(luma(look(grade, grey(0.25)))).toBeLessThan(0.42);
  });

  test.each(["moody", "crisp"] as const)("%s's blacks get where they're aimed", (mood) => {
    const s = picture([grey(0.11), 0.2], [grey(0.45), 0.5], [grey(0.85), 0.3]);
    const { before, aims, after } = filmGrade(s, undefined, mood);
    expect(after.q[0]).toBeCloseTo(aims.q[0] as number, 2);
    expect(after.q[0]).toBeLessThan(0.4 * (before.q[0] as number));
  });

  test.each(FILM_MOODS)("a black and white picture stays black and white (%s)", (mood) => {
    const s = picture([grey(0.1), 0.3], [grey(0.5), 0.4], [grey(0.85), 0.3]);
    const { grade } = filmGrade(s, undefined, mood);
    for (const v of [0.1, 0.3, 0.5, 0.85]) expect(chroma(look(grade, grey(v)))).toBeLessThan(0.002);
  });

  test("lamplight stays warm; a green cast on the same room goes", () => {
    const lit = (t: V3) =>
      ROOM.map(([c, n]) => [c.map((v, i) => v * (t[i] as number)) as V3, n] as [V3, number]);
    const lamp = filmGrade(picture(...lit([1, 0.92, 0.8])));
    expect(lamp.after.mids?.[1]).toBeGreaterThan(0.6 * (lamp.before.mids?.[1] as number));
    const tube = filmGrade(picture(...lit([0.9, 1, 0.9])));
    const wall: V3 = [0.36, 0.4, 0.36];
    const green = (c: V3) => -displayToOklab(c)[1];
    expect(green(look(tube.grade, wall))).toBeLessThan(0.7 * green(wall));
  });
});

describe("a film grade is kind to faces", () => {
  test.each([
    ["light", LIGHT],
    ["dark", DARK],
  ])("%s skin isn't darkened, greyed or turned pink or yellow", (_, skin) => {
    const { grade } = filmGrade(picture(...ROOM, [skin, 0.2]));
    const face = look(grade, skin);
    expect(luma(face)).toBeGreaterThan(0.9 * luma(skin));
    expect(chroma(face)).toBeGreaterThan(0.027);
    expect(hue(face)).toBeGreaterThan(40);
    expect(hue(face)).toBeLessThan(80);
  });

  test.each([0.012, 0.019, 0.03])(
    "a small lit face in the dark isn't burnt (%d of it)",
    (share) => {
      const s = picture([grey(0.06), 0.6], [grey(0.12), 0.4 - share], [LIGHT, share]);
      const { grade } = filmGrade(s);
      expect(luma(look(grade, LIGHT))).toBeLessThan(1.15 * luma(LIGHT));
      expect(luma(look(grade, LIGHT))).toBeGreaterThan(0.9 * luma(LIGHT));
    },
  );

  test("a face before a green wall isn't taken for the light", () => {
    const { grade } = filmGrade(picture([[0.2, 0.7, 0.25], 0.7], [LIGHT, 0.3]));
    expect(grade.gainB / grade.gainR).toBeLessThan(1.08);
    expect(grade.gainB / grade.gainR).toBeGreaterThan(0.93);
  });

  test("a pink face comes toward film's, and no hue curve cuts it out of its surroundings", () => {
    const pink: V3 = [0.72, 0.5, 0.47];
    const { grade } = filmGrade(picture(...ROOM, [pink, 0.2]));
    expect(hue(look(grade, pink))).toBeGreaterThan(hue(pink) + 5);
    expect([grade.hueHue, grade.hueSat, grade.hueLuma]).toEqual(["", "", ""]);
  });
});

describe("a film grade is fitted, not laid on", () => {
  const day = picture(...ROOM, [LIGHT, 0.2]);
  const dim = picture([grey(0.04), 0.4], [grey(0.15), 0.5], [grey(0.7), 0.1]);

  test("two pictures get two grades, both with contrast", () => {
    const [a, b] = [filmGrade(day), filmGrade(dim)];
    expect(a.grade.curve).not.toBe(b.grade.curve);
    for (const r of [a, b]) {
      expect(checkGrade(r.grade).ok).toBe(true);
      expect(r.grade.look).toBe("");
    }
  });

  test("the moods differ as their films do: moody is darker, crisp's black is blacker", () => {
    const q = Object.fromEntries(
      FILM_MOODS.map((m) => [m, filmGrade(day, undefined, m).after.q]),
    ) as Record<Mood, number[]>;
    expect(q.moody[3]).toBeLessThan(0.92 * (q.natural[3] as number));
    expect(q.crisp[0]).toBeLessThan(q.natural[0] as number);
  });

  test("strength 0 changes nothing, and half is in between", () => {
    const none = filmGrade(day, undefined, "natural", 0).grade;
    const [half, all] = [0.5, 1].map((k) => filmGrade(day, undefined, "natural", k).grade);
    for (const c of [grey(0.1), grey(0.5), LIGHT, [0.2, 0.4, 0.7] as V3])
      look(none, c).forEach((v, i) => {
        expect(v).toBeCloseTo(c[i] as number, 2);
      });
    const dark = (g?: Grade) => luma(look(g as Grade, grey(0.2)));
    expect(dark(half)).toBeLessThan(dark(none));
    expect(dark(half)).toBeGreaterThan(dark(all));
  });

  test("run again at a lower strength, it takes the last grade back, not up to it", () => {
    const full = filmGrade(day).grade;
    const less = filmGrade(day, full, "natural", 0.4).grade;
    const off = (g: Grade) => Math.abs(luma(look(g, grey(0.2))) - 0.2);
    expect(off(less)).toBeLessThan(0.6 * off(full));
  });

  test("it starts from the base's exposure and finishing, and grading again changes nothing", () => {
    const base: Grade = {
      ...GRADE_DEFAULTS,
      exposure: 0.4,
      grain: 0.2,
      contrast: 1.4,
      look: "faded",
    };
    const once = filmGrade(day, base).grade;
    expect(once).toMatchObject({ exposure: 0.4, grain: 0.2, contrast: 1, look: "" });
    // Exactly nothing: the fit's own white balance isn't in the settings it starts from.
    expect(filmGrade(day, once).grade).toEqual(once);
  });

  test("the base's own white balance is kept, and the fit's goes in the gains", () => {
    const base: Grade = { ...GRADE_DEFAULTS, temperature: -20, tint: 5 };
    const { grade } = filmGrade(day, base);
    expect(grade).toMatchObject({ temperature: -20, tint: 5 });
    expect([grade.gainR, grade.gainG, grade.gainB]).not.toEqual([1, 1, 1]);
  });

  test("log footage read through its input is graded like the same shot in Rec.709", () => {
    const shot = pristine();
    const plain = filmGrade(shot).after;
    const log = filmGrade(asLog(shot, "slog3"), { ...GRADE_DEFAULTS, input: "slog3" }).after;
    expect(Math.abs((log.q[3] as number) - (plain.q[3] as number))).toBeLessThan(0.04);
    expect(Math.abs((log.skin?.hue ?? 0) - (plain.skin?.hue ?? 0))).toBeLessThan(6);
  });
});
