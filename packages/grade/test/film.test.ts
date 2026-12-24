import { describe, expect, test } from "bun:test";
import { gradePixel } from "../src/bake.ts";
import { displayToOklab, luma, toLch } from "../src/colour.ts";
import { FILM_MOODS, type FilmLight, filmGrade, type Mood } from "../src/film.ts";
import { MOODS } from "../src/film-aims.ts";
import { toneAims } from "../src/film-tone.ts";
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

  describe("in a dim room that's lifted", () => {
    const { grade, before, after } = filmGrade(
      picture([grey(0.05), 0.4], [grey(0.12), 0.4], [grey(0.25), 0.17], [grey(0.85), 0.03]),
    );
    const ramp = (c: V3) =>
      Array.from({ length: 41 }, (_, i) => luma(look(grade, c.map((v) => (v * i) / 40) as V3)));

    test("a lamp keeps its shape", () => {
      expect(after.q[3]).toBeGreaterThan(1.3 * (before.q[3] as number));
      const shade = ramp(grey(1));
      expect((shade[37] as number) - (shade[31] as number)).toBeGreaterThan(0.05);
    });

    test.each([
      ["a blue sign", [0.35, 0.6, 1]],
      ["a red one", [1, 0.3, 0.25]],
      ["a yellow lamp", [1, 0.85, 0.2]],
      ["a green one", [0.4, 1, 0.35]],
      ["a sky", [0.8, 0.9, 1]],
    ] as [string, V3][])("%s gets no darker the brighter it is", (_, c) => {
      const y = ramp(c);
      for (const [i, v] of y.slice(1).entries())
        expect(v).toBeGreaterThan((y[i] as number) - 0.002);
    });
  });

  test("what vivid colours lose to the dyes is allowed for, and tones near a face go with it", () => {
    const { before, after } = filmGrade(
      picture(
        ...([
          [[0.1, 0.35, 0.6], 0.3],
          [[0.6, 0.2, 0.12], 0.2],
          [[0.25, 0.45, 0.12], 0.25],
          [grey(0.12), 0.1],
          [[0.55, 0.75, 0.95], 0.15],
        ] as [V3, number][]),
      ),
    );
    const { q } = toneAims(before, MOODS.natural);
    const off = (v?: number, w?: number) => Math.abs((v as number) - (w as number));
    expect(off(after.q[3], q[3])).toBeLessThan(0.06);
    const skin = { rgb: DARK, hue: 50, chroma: 0.07, luma: before.q[3] as number, face: 0.4 };
    const near = toneAims({ ...before, skin }, MOODS.natural);
    expect(off(q[3], near.skin)).toBeGreaterThan(0.03);
    expect(off(near.q[3], near.skin)).toBeLessThan(0.01);
  });

  // Under water: everything between a fifth and two fifths of white.
  const WATER: [V3, number][] = [
    [grey(0.22), 0.3],
    [grey(0.29), 0.5],
    [grey(0.38), 0.2],
  ];
  const spread = (q: number[]) => (q[5] as number) - (q[1] as number);

  test("a dim picture under a veil gets blacks and contrast, not milk, and no more than footage stands", () => {
    const { grade, before, after } = filmGrade(picture(...WATER));
    expect(after.q[0]).toBeLessThan(0.7 * (before.q[0] as number));
    expect(spread(after.q)).toBeGreaterThan(1.4 * spread(before.q));
    const steps = Array.from({ length: 50 }, (_, i) => luma(look(grade, grey(i / 50))));
    const steepest = Math.max(...steps.slice(1).map((v, i) => 50 * (v - (steps[i] as number))));
    expect(steepest).toBeWithin(1.3, 2.5);
  });

  test("the same with something black in it is only dark, and gets more light", () => {
    const { before, after } = filmGrade(picture(...WATER, [grey(0.02), 0.15]));
    expect(after.q[3]).toBeGreaterThan(1.05 * (before.q[3] as number));
    expect(after.q[0]).toBeLessThan(0.03);
  });

  test("a bright sky isn't pulled down to grey", () => {
    const sky: V3 = [0.86, 0.92, 0.97];
    const { grade } = filmGrade(picture([sky, 0.5], [grey(0.3), 0.3], [grey(0.1), 0.2]));
    expect(luma(look(grade, sky))).toBeGreaterThan(0.93 * luma(sky));
  });

  test("a phone's vivid blue sky stays blue and light, over sand the colour of skin", () => {
    const sky: V3 = [0.33, 0.69, 0.97];
    const sand: V3 = [0.86, 0.72, 0.58];
    const { grade } = filmGrade(picture([sky, 0.4], [sand, 0.35], [grey(0.25), 0.25]));
    const [was, is] = [sky, look(grade, sky)].map((c) => toLch(displayToOklab(c))) as [V3, V3];
    expect(is[0]).toBeGreaterThan(was[0] - 0.08);
    expect(is[1]).toBeGreaterThan(0.8 * was[1]);
    expect(Math.abs(is[2] - was[2])).toBeLessThan(8);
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
      expect((v - (steps[i] as number)) / 0.04).toBeLessThan(1.6);
    // The edge itself, part cloud and part sky, is no more coloured against the cloud than it was.
    const ab = (c: V3) => displayToOklab(c).slice(1) as [number, number];
    const apart = (a: V3, b: V3) => Math.hypot(ab(a)[0] - ab(b)[0], ab(a)[1] - ab(b)[1]);
    for (const k of [0.1, 0.3, 0.5]) {
      const edge = [0.13, 0.1, 0.06].map((v) => 0.93 - k * v) as V3;
      expect(apart(look(grade, edge), look(grade, grey(0.93)))).toBeLessThan(
        1.6 * apart(edge, grey(0.93)) + 0.002,
      );
    }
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
    expect(luma(look(grade, grey(0.02)))).toBeLessThan(0.04);
    expect(luma(look(grade, LIGHT))).toBeLessThan(1.15 * luma(LIGHT));
  });

  test("a picture with contrast enough keeps more of its shade than a flat one", () => {
    const shade = (q: number[]) =>
      (toneAims({ q, peak: 1, chroma: 0.1 }, MOODS.natural).q[1] as number) / (q[1] as number);
    expect(shade([0.03, 0.08, 0.2, 0.42, 0.66, 0.9, 0.95])).toBeGreaterThan(0.6);
    expect(shade([0.1, 0.15, 0.3, 0.42, 0.55, 0.65, 0.72])).toBeLessThan(0.5);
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

  test.each(FILM_MOODS)("a black and white picture stays black and white (%s)", (mood) => {
    const s = picture([grey(0.1), 0.3], [grey(0.5), 0.4], [grey(0.85), 0.3]);
    const { grade } = filmGrade(s, undefined, mood);
    for (const v of [0.1, 0.3, 0.5, 0.85]) expect(chroma(look(grade, grey(v)))).toBeLessThan(0.002);
  });

  test("crisp's blacks come well down off grey ones", () => {
    const s = picture([grey(0.11), 0.2], [grey(0.45), 0.5], [grey(0.85), 0.3]);
    const { before, after } = filmGrade(s, undefined, "crisp");
    expect(after.q[0]).toBeLessThan(0.65 * (before.q[0] as number));
  });

  test("lamplight stays warm, and `white` takes a green cast off the same room", () => {
    const lit = (t: V3) =>
      ROOM.map(([c, n]) => [c.map((v, i) => v * (t[i] as number)) as V3, n] as [V3, number]);
    const lamp = filmGrade(picture(...lit([1, 0.92, 0.8])));
    const lampWall: V3 = [0.4, 0.368, 0.32];
    const warm = (c: V3) => displayToOklab(c)[2];
    expect(warm(look(lamp.grade, lampWall))).toBeGreaterThan(0.7 * warm(lampWall));
    const kept = filmGrade(picture(...lit([1, 0.92, 0.8])), undefined, "natural", 1, "keep");
    expect(warm(look(kept.grade, lampWall))).toBeGreaterThan(0.8 * warm(lampWall));
    const wall: V3 = [0.36, 0.4, 0.36];
    const tube = (light: FilmLight) => {
      const { grade } = filmGrade(picture(...lit([0.9, 1, 0.9])), undefined, "natural", 1, light);
      return -displayToOklab(look(grade, wall))[1];
    };
    expect(tube("auto")).toBeLessThan(0.8 * tube("keep"));
    expect(Math.abs(tube("white"))).toBeLessThan(0.1 * tube("keep"));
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

  test("a face before a green wall isn't taken for the light", () => {
    const { grade } = filmGrade(picture([[0.2, 0.7, 0.25], 0.7], [LIGHT, 0.3]));
    expect(grade.gainB / grade.gainR).toBeLessThan(1.08);
    expect(grade.gainB / grade.gainR).toBeGreaterThan(0.93);
  });

  test("a pink face comes toward film's, and no hue curve cuts it out of its surroundings", () => {
    const pink: V3 = [0.72, 0.5, 0.47];
    const { grade } = filmGrade(picture(...ROOM, [pink, 0.2]));
    expect(hue(look(grade, pink))).toBeGreaterThan(hue(pink) + 2);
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
    expect(Math.abs((log.q[3] as number) - (plain.q[3] as number))).toBeLessThan(0.05);
    expect(Math.abs((log.skin?.hue ?? 0) - (plain.skin?.hue ?? 0))).toBeLessThan(8);
  });
});
