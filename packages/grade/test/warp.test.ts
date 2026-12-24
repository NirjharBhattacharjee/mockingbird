/** The two colour steps a film print and a colourist's hand add: dyes, and "this colour becomes that one" (docs/COLOUR.md §2). */
import { describe, expect, test } from "bun:test";
import { cube, gradePixel, parseCube, sample } from "../src/bake.ts";
import { deltaE2000, displayToLab, displayToOklab, hueDelta, luma, toLch } from "../src/colour.ts";
import { checkGrade, GRADE_DEFAULTS, type Grade } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { random } from "../src/stats.ts";

const grade = (g: Partial<Grade>): Grade => ({ ...GRADE_DEFAULTS, ...g });
const hex = (h: string) => [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as V3;
const off = (a: V3, b: V3) => deltaE2000(displayToLab(a), displayToLab(b));

describe("density", () => {
  const film = grade({ density: 1 });
  test("greys, black and white come back exactly", () => {
    for (const v of [0, 0.02, 0.18, 0.5, 0.9, 1])
      for (const c of gradePixel([v, v, v], film)) expect(c).toBeCloseTo(v, 9);
  });
  test("vivid colours go deeper, not louder, and keep their hue, but for yellow and teal, which lean as film's do", () => {
    const most = { d03020: 1, "3a8a2a": 1, "2a50c0": 1, e0c020: 1, "20a0a8": 3 };
    for (const [h, turn] of Object.entries(most)) {
      const c = hex(h);
      const d = gradePixel(c, film);
      expect([h, luma(d) < luma(c)]).toEqual([h, true]);
      const by = hueDelta(toLch(displayToOklab(c))[2], toLch(displayToOklab(d))[2]);
      expect([h, Math.abs(by) < turn]).toEqual([h, true]);
    }
  });
  test("a colour as vivid as a screen goes stays itself: a pool isn't black", () => {
    const pool: V3 = [0, 0.4, 0.62];
    expect(luma(gradePixel(pool, grade({ density: 1.5 })))).toBeGreaterThan(0.6 * luma(pool));
  });
  test("holds hues through the curve, which on its own turns a sky cyan and grass olive", () => {
    const curve = "0/0 0.25/0.12 0.75/0.9 1/1";
    const turn = (c: V3, g: Partial<Grade>) =>
      Math.abs(
        hueDelta(
          toLch(displayToOklab(c))[2],
          toLch(displayToOklab(gradePixel(c, grade({ curve, ...g }))))[2],
        ),
      );
    for (const c of [
      [0.5, 0.72, 0.95],
      [0.45, 0.62, 0.15],
    ] as V3[]) {
      expect(turn(c, {})).toBeGreaterThan(5);
      expect(turn(c, { density: 1 })).toBeLessThan(4);
    }
    // Where a curve flattens, near white, it takes a light sky's colour too.
    const flat = "0/0 0.5/0.7 0.8/0.95 1/1";
    const left = (g: Partial<Grade>, c: V3 = [0.7, 0.85, 1]) =>
      toLch(displayToOklab(gradePixel(c, grade({ curve: flat, ...g }))))[1] /
      toLch(displayToOklab(c))[1];
    expect(left({})).toBeLessThan(0.5);
    expect(left({ density: 1 })).toBeGreaterThan(0.85);
    // Greys have no hue to hold.
    expect(gradePixel([0.25, 0.25, 0.25], grade({ curve, density: 1 }))[0]).toBeCloseTo(0.12, 6);
  });
});

describe("a warp", () => {
  const g = grade({ warp: "c48a7e>c08f6c" });
  test("puts its colour on the other, in the light and in the shade", () => {
    expect(off(gradePixel(hex("c48a7e"), g), hex("c08f6c"))).toBeLessThan(0.5);
    const lighter = grade({ warp: "c48a7e>e0a894" });
    expect(off(gradePixel(hex("c48a7e"), lighter), hex("e0a894"))).toBeLessThan(0.5);
    const [shade, was] = [hex("624540"), toLch(displayToOklab(hex("624540")))[2]];
    expect(toLch(displayToOklab(gradePixel(shade, g)))[2]).toBeGreaterThan(was + 15);
  });
  test("moves no grey, and nothing far from its colour", () => {
    for (const h of ["000000", "404040", "808080", "ffffff"])
      expect(off(gradePixel(hex(h), g), hex(h))).toBeLessThan(0.05);
    for (const h of ["c02020", "3060c0", "4a7a30", "e0c020"])
      expect(off(gradePixel(hex(h), g), hex(h))).toBeLessThan(0.5);
  });
  test("is smooth enough for the 33-point LUT", () => {
    const lut = parseCube(cube(g));
    const r = random(5);
    const all = Array.from({ length: 2000 }, () => {
      const c: V3 = [r(), r(), r()];
      return off(sample(lut, c), gradePixel(c, g));
    });
    expect(Math.max(...all)).toBeLessThan(1.5);
  });
  test("is checked, and says why it's wrong", () => {
    const why = (warp: unknown) => {
      const r = checkGrade({ warp });
      return r.ok ? "" : r.error;
    };
    expect(why("c48a7e>c58f72 #3060c0>#3050a0")).toBe("");
    expect(why("c48a7e")).toContain("isn't from>to");
    expect(why("808080>c58f72")).toContain("a grey");
    expect(why(Array.from({ length: 9 }, () => "c48a7e>c58f72").join(" "))).toContain("at most 8");
    expect(why(3)).toContain("must be a string");
  });
});
