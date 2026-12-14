import { expect, test } from "bun:test";
import { gradePixel } from "../src/bake.ts";
import { cdlOff } from "../src/cdl.ts";
import {
  displayToOklab,
  fromLch,
  hueDelta,
  oklabToDisplay,
  SKIN_HUE,
  toLch,
} from "../src/colour.ts";
import { GRADE_DEFAULTS, GRADE_RANGES, type Grade, type GradeNumber } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { hueCurveOf, oklabOff } from "../src/secondary.ts";
import { toneCurve, toneOff } from "../src/tone.ts";

const grade = (g: Partial<Grade>): Grade => ({ ...GRADE_DEFAULTS, ...g });
const lch = (c: V3) => toLch(displayToOklab(c));
/** A display colour from OkLCh. */
const colour = (L: number, C: number, h: number) => oklabToDisplay(fromLch([L, C, h]));
const luma = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

const NEW_NUMBERS: GradeNumber[] = [
  "cdlSlopeR",
  "cdlSlopeG",
  "cdlSlopeB",
  "cdlOffsetR",
  "cdlOffsetG",
  "cdlOffsetB",
  "cdlPowerR",
  "cdlPowerG",
  "cdlPowerB",
  "cdlSat",
  "highlights",
  "shadows",
  "whites",
  "blacks",
  "shadowA",
  "shadowB",
  "midA",
  "midB",
  "highA",
  "highB",
  "vibrance",
];
const SECONDARY = ["hueHue", "hueSat", "hueLuma", "lumaSat", "satSat"] as const;

test("each new stage is skipped at its default and runs off it", () => {
  expect([cdlOff, toneOff, oklabOff].map((off) => off(GRADE_DEFAULTS))).toEqual([true, true, true]);
  const probes: V3[] = [
    [0.6, 0.4, 0.3],
    [0.1, 0.12, 0.08],
    [0.9, 0.85, 0.95],
    [0.5, 0.5, 0.5],
  ];
  const moves = (g: Grade) =>
    probes.some((p) => gradePixel(p, g).some((v, i) => Math.abs(v - (p[i] as number)) > 1e-4));
  for (const k of NEW_NUMBERS) {
    const r = GRADE_RANGES[k];
    const g = grade({ [k]: r.default + (r.max - r.default) / 2 });
    expect([k, [cdlOff, toneOff, oklabOff].some((off) => !off(g)), moves(g)]).toEqual([
      k,
      true,
      true,
    ]);
  }
  for (const k of SECONDARY) {
    const g = grade({ [k]: "0/0.3 1/0.3" });
    expect([k, oklabOff(g), moves(g)]).toEqual([k, false, true]);
  }
  // zoneBalance only shapes the wheels: alone it's nothing.
  expect(oklabOff(grade({ zoneBalance: 0.5 }))).toBe(true);
});

test("the CDL matches hand-worked values", () => {
  // (0.5 × 1.2 + 0.05)^2 = 0.4225
  const g = grade({ cdlSlopeR: 1.2, cdlOffsetR: 0.05, cdlPowerR: 2 });
  expect(gradePixel([0.5, 0.5, 0.5], g)[0]).toBeCloseTo(0.4225, 9);
  // 0.7 × 2 clamps to 1 before the power: 1^0.5 = 1.
  expect(gradePixel([0.7, 0.2, 0.2], grade({ cdlSlopeR: 2, cdlPowerR: 0.5 }))[0]).toBe(1);
  // A negative result clamps to 0: 0.1 − 0.3.
  expect(gradePixel([0.1, 0.5, 0.5], grade({ cdlOffsetR: -0.3 }))[0]).toBe(0);
  // Saturation 0 is Rec.709 luma: 0.2126·0.8 + 0.7152·0.4 + 0.0722·0.2 = 0.4706.
  const grey = gradePixel([0.8, 0.4, 0.2], grade({ cdlSat: 0 }));
  for (const v of grey) expect(v).toBeCloseTo(0.4706, 9);
  // Saturation 2 about that luma, clamped: 0.4706 + 2 × (0.8 − 0.4706) = 1.1294 → 1.
  const sat = gradePixel([0.8, 0.4, 0.2], grade({ cdlSat: 2 }));
  expect(sat[0]).toBe(1);
  expect(sat[1]).toBeCloseTo(0.4706 + 2 * (0.4 - 0.4706), 9);
  expect(sat[2]).toBe(0);
});

const T = (g: Partial<Grade>) => toneCurve(grade(g));

test("the tone curve is monotone for every setting in range", () => {
  const vals = [-100, -50, 0, 50, 100];
  for (const highlights of vals)
    for (const shadows of vals)
      for (const whites of vals)
        for (const blacks of vals) {
          const f = T({ highlights, shadows, whites, blacks });
          let last = -Infinity;
          for (let i = 0; i <= 1024; i++) {
            const y = f(i / 1024);
            if (!(y > last))
              throw new Error(
                `not monotone at ${i / 1024}: ${[highlights, shadows, whites, blacks]}`,
              );
            last = y;
          }
        }
});

test("shadows and highlights keep the ends and move their own half", () => {
  for (const v of [-100, -50, 50, 100]) {
    for (const k of ["shadows", "highlights"] as const) {
      const f = T({ [k]: v });
      expect([f(0), f(1)]).toEqual([0, 1]);
    }
  }
  const sh = T({ shadows: 100 });
  const lift = sh(0.2) - 0.2;
  expect(lift).toBeGreaterThanOrEqual(0.05);
  expect(lift).toBeLessThanOrEqual(0.12);
  expect(Math.abs(sh(0.8) - 0.8)).toBeLessThan(lift / 4);
  const hi = T({ highlights: 100 });
  const raise = hi(0.8) - 0.8;
  expect(raise).toBeGreaterThanOrEqual(0.05);
  expect(raise).toBeLessThanOrEqual(0.12);
  expect(Math.abs(hi(0.2) - 0.2)).toBeLessThan(raise / 4);
  // −100 is the mirror image.
  expect(T({ shadows: -100 })(0.2) - 0.2).toBeCloseTo(-lift, 9);
});

test("blacks and whites move their end by up to 0.1 and the mids much less", () => {
  for (const v of [-100, -50, 50, 100]) {
    const b = T({ blacks: v });
    const w = T({ whites: v });
    expect(b(0)).toBeCloseTo(v / 1000, 9);
    expect(w(1) - 1).toBeCloseTo(v / 1000, 9);
    expect(Math.abs(b(0.5) - 0.5)).toBeLessThan(0.3 * Math.abs(b(0)));
    expect(Math.abs(w(0.5) - 0.5)).toBeLessThan(0.3 * Math.abs(w(1) - 1));
  }
});

test("the tone sliders move luma along the curve and keep a colour's hue", () => {
  const c: V3 = [0.6, 0.4, 0.3];
  const h0 = lch(c)[2];
  for (const k of ["highlights", "shadows", "whites", "blacks"] as const)
    for (const v of [-100, 100]) {
      const out = gradePixel(c, grade({ [k]: v }));
      expect(luma(out)).toBeCloseTo(T({ [k]: v })(luma(c)), 9);
      expect([k, v, Math.abs(hueDelta(h0, lch(out)[2])) < 0.5]).toEqual([k, v, true]);
    }
  // Near black it adds instead: blacks +100 lifts black to grey 0.1.
  for (const v of gradePixel([0, 0, 0], grade({ blacks: 100 }))) expect(v).toBeCloseTo(0.1, 9);
});

test("the colour wheels move a and b by zone and keep L", () => {
  const dark = gradePixel([0.15, 0.15, 0.15], grade({ shadowB: 0.05 }));
  const light = gradePixel([0.85, 0.85, 0.85], grade({ shadowB: 0.05 }));
  const [Ld, , bd] = displayToOklab(dark);
  const [Ll, , bl] = displayToOklab(light);
  expect(Ld).toBeCloseTo(displayToOklab([0.15, 0.15, 0.15])[0], 6);
  expect(Ll).toBeCloseTo(displayToOklab([0.85, 0.85, 0.85])[0], 6);
  expect(bd).toBeGreaterThan(3 * bl);
  // Mid grey (L about 0.6) gets the zone weights' mids share of the mid wheel.
  const mid = displayToOklab(gradePixel([0.5, 0.5, 0.5], grade({ midA: 0.04 })));
  const x = displayToOklab([0.5, 0.5, 0.5])[0];
  expect(mid[1]).toBeCloseTo(0.04 * 2 * x * (1 - x), 6);
  // zoneBalance above 0 counts more as highlights.
  const hl = (zoneBalance: number) =>
    displayToOklab(gradePixel([0.5, 0.5, 0.5], grade({ highB: 0.05, zoneBalance })))[2];
  expect(hl(1)).toBeGreaterThan(hl(0));
});

test("hue curves wrap round without overshooting", () => {
  const f = hueCurveOf("0.3/0.6 0.7/0.4") as (x: number) => number;
  expect(f(0.001)).toBeCloseTo(f(0.999), 2);
  for (let x = 0; x <= 1; x += 0.001) {
    expect(f(x)).toBeGreaterThanOrEqual(0.4);
    expect(f(x)).toBeLessThanOrEqual(0.6);
  }
  // A point at 0 and at 1 with the same y is fine.
  expect(hueCurveOf("0/0.6 0.5/0.4 1/0.6")?.(0.5)).toBeCloseTo(0.4, 9);
  expect(hueCurveOf("0.5/0.7")?.(0.1)).toBeCloseTo(0.7, 9);
});

test("the secondary curves do what they say in OkLCh", () => {
  const c = colour(0.65, 0.1, 36);
  // A bump at hue 36° (x 0.1) of y 0.75: +30°.
  const hh = gradePixel(c, grade({ hueHue: "0/0.5 0.1/0.75 0.2/0.5" }));
  expect(hueDelta(36, lch(hh)[2])).toBeCloseTo(30, 1);
  // ...and a hue far from it doesn't move.
  const far = colour(0.65, 0.1, 250);
  expect(
    hueDelta(250, lch(gradePixel(far, grade({ hueHue: "0/0.5 0.1/0.75 0.2/0.5" })))[2]),
  ).toBeCloseTo(0, 3);
  // hueSat, lumaSat and satSat scale chroma by 2y.
  for (const k of ["hueSat", "lumaSat", "satSat"] as const)
    expect([k, lch(gradePixel(c, grade({ [k]: "0/0.25 1/0.25" })))[1]]).toEqual([
      k,
      expect.closeTo(0.05, 4),
    ]);
  // hueLuma lifts a coloured pixel, weighted by chroma, and leaves grey alone.
  const up = lch(gradePixel(c, grade({ hueLuma: "0/0.75 1/0.75" })))[0];
  expect(up - 0.65).toBeCloseTo(0.1, 4);
  const grey = gradePixel([0.5, 0.5, 0.5], grade({ hueLuma: "0/1 1/1", hueSat: "0/1 1/1" }));
  for (const v of grey) expect(v).toBeCloseTo(0.5, 6);
});

test("a colour pushed out of gamut loses chroma, not hue", () => {
  const g = grade({ hueSat: "0/1 1/1", vibrance: 100 });
  for (const h of [0, 45, 100, 150, 200, 265, 330]) {
    const c = colour(0.6, 0.08, h);
    expect(c.every((v) => v > 0 && v < 1)).toBe(true);
    const out = gradePixel(c, g);
    expect([h, Math.abs(hueDelta(lch(c)[2], lch(out)[2])) < 2]).toEqual([h, true]);
    expect(lch(out)[1]).toBeGreaterThan(0.08);
  }
});

test("vibrance changes skin's chroma at least 60% less than a cyan's", () => {
  for (const v of [-100, -50, 50, 100]) {
    const skin = colour(0.7, 0.07, SKIN_HUE);
    const cyan = colour(0.7, 0.07, 195);
    const dc = (c: V3) => Math.abs(lch(gradePixel(c, grade({ vibrance: v })))[1] - lch(c)[1]);
    expect(dc(skin)).toBeLessThanOrEqual(0.4 * dc(cyan));
  }
  // Duller colours move more than vivid ones.
  const rel = (C: number) => lch(gradePixel(colour(0.6, C, 250), grade({ vibrance: 50 })))[1] / C;
  expect(rel(0.03)).toBeGreaterThan(rel(0.12));
});
