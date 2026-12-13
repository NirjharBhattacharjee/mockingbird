import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cube, curveOf, gradeFilter, gradeLut, gradePixel, parseCube } from "../src/bake.ts";
import { GRADE_DEFAULTS, type Grade } from "../src/index.ts";
import { DECODE, TO_709 } from "../src/inputs.ts";

const grade = (g: Partial<Grade>): Grade => ({ ...GRADE_DEFAULTS, ...g });
/** A 10-bit video-range code value as the 0-1 lut3d sees. */
const cv = (n: number) => (n - 64) / 876;

test("the identity grade bakes an exact identity LUT", () => {
  const lut = parseCube(cube(GRADE_DEFAULTS, undefined, 9));
  for (let i = 0; i < 9 ** 3; i++) {
    const want = [i % 9, Math.floor(i / 9) % 9, Math.floor(i / 81)].map((k) => k / 8);
    expect([...lut.data.slice(i * 3, i * 3 + 3)]).toEqual(want);
  }
});

test("each log input decodes its maker's 18% grey to 0.18", () => {
  // Published code values (10-bit): S-Log3 420, V-Log 433, Canon Log 3 351, LogC3 EI 800 400.
  // Apple's white paper gives the curve; grey is its value at 0.18, 0.4883 of the signal.
  const grey: [keyof typeof DECODE, number][] = [
    ["slog3", cv(420)],
    ["vlog", cv(433)],
    ["clog3", cv(351)],
    ["logc3", cv(400)],
    ["applelog", 0.4883],
  ];
  for (const [input, v] of grey)
    expect([input, DECODE[input](v)]).toEqual([input, expect.closeTo(0.18, 2.5)]);
  // Grey stays grey through every gamut: each row of a matrix to Rec.709 sums to 1.
  for (const m of Object.values(TO_709))
    for (const row of m) expect(row[0] + row[1] + row[2]).toBeCloseTo(1, 6);
});

test("the settings move the picture the way they say", () => {
  const mid: [number, number, number] = [0.5, 0.5, 0.5];
  // +1 stop doubles the light: 0.5 signal is 0.5^2.4 light.
  const up = gradePixel(mid, grade({ exposure: 1 }))[0];
  expect(up ** 2.4).toBeCloseTo(2 * 0.5 ** 2.4, 6);
  expect(gradePixel(mid, grade({ liftM: 0.2 }))[0]).toBeCloseTo(0.6, 6);
  expect(gradePixel(mid, grade({ gainR: 1.2 }))).toEqual([0.6, 0.5, 0.5]);
  expect(gradePixel([0.25, 0.25, 0.25], grade({ gammaM: 2 }))[0]).toBeCloseTo(0.5, 6);
  expect(gradePixel([0.4, 0.4, 0.4], grade({ contrast: 2 }))[0]).toBeCloseTo(0.3, 6);
  expect(gradePixel([0.8, 0.2, 0.2], grade({ saturation: 0 })).every((v, _, a) => v === a[0])).toBe(
    true,
  );
  const [r, , b] = gradePixel(mid, grade({ temperature: 50 }));
  expect(r).toBeGreaterThan(b);
  // Log grey comes out a mid grey, not the flat log value.
  expect(gradePixel([cv(420), cv(420), cv(420)], grade({ input: "slog3" }))[0]).toBeCloseTo(
    0.458,
    2,
  );
});

test("a curve passes through its points without overshooting", () => {
  const f = curveOf("0/0 0.5/0.58 1/1");
  expect(f?.(0.5)).toBeCloseTo(0.58, 6);
  let last = -1;
  for (let x = 0; x <= 1; x += 0.01) {
    const y = f?.(x) ?? 0;
    expect(y).toBeGreaterThanOrEqual(last);
    last = y;
  }
  expect(curveOf("")).toBeUndefined();
});

test("a look is mixed in by lookMix, and the LUT's file is named by its hash", () => {
  const dir = mkdtempSync(join(tmpdir(), "grade-"));
  const looks = join(import.meta.dir, "..", "..", "..", "plugin", "skills", "color-grade", "luts");
  try {
    const none = gradeLut(grade({ look: "faded", lookMix: 0 }), looks, dir);
    expect(readFileSync(none, "utf8")).toBe(cube(GRADE_DEFAULTS));
    const half = parseCube(
      readFileSync(gradeLut(grade({ look: "faded", lookMix: 0.5 }), looks, dir), "utf8"),
    );
    const full = parseCube(readFileSync(gradeLut(grade({ look: "faded" }), looks, dir), "utf8"));
    // Black: faded lifts it to about 0.08; half of that at half the mix.
    expect(half.data[0]).toBeCloseTo((full.data[0] as number) / 2, 4);
    expect(gradeLut(grade({ look: "faded" }), looks, dir)).toMatch(
      /mockingbird-grade-[0-9a-f]{12}\.cube$/,
    );
    const f = gradeFilter(none, "slog3");
    expect(f.match(/lut3d=/g)?.length).toBe(1);
    expect(gradeFilter(none, "applelog")).toContain("in_color_matrix=bt2020");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
