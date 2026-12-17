import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cube, curveOf, gradeFilter, gradeLut, gradePixel, parseCube } from "../src/bake.ts";
import { GRADE_DEFAULTS, type Grade } from "../src/index.ts";
import { DECODE, TO_709 } from "../src/inputs.ts";

const grade = (g: Partial<Grade>): Grade => ({ ...GRADE_DEFAULTS, ...g });
/** A 10-bit video-range code value as the 0-1 lut3d sees. */
const cv = (n: number) => (n - 64) / 876;

const LOOKS = join(import.meta.dir, "..", "..", "..", "plugin", "skills", "color-grade", "luts");

test("the identity grade bakes an exact identity LUT at every size", () => {
  for (const n of [2, 9, 17, 33, 65]) {
    const lut = parseCube(cube(GRADE_DEFAULTS, undefined, n));
    for (let i = 0; i < n ** 3; i++) {
      const want = [i % n, Math.floor(i / n) % n, Math.floor(i / n ** 2)].map((k) => k / (n - 1));
      for (let c = 0; c < 3; c++)
        if (lut.data[i * 3 + c] !== Number((want[c] as number).toFixed(6)))
          throw new Error(`size ${n}, point ${i}`);
    }
  }
});

test("a grade made before #560 bakes the same file", () => {
  // Hashes of these grades' text baked on the foundation commit (d798a2a).
  const look = parseCube(readFileSync(join(LOOKS, "warm-film.cube"), "utf8"));
  const old = grade({
    ...{ input: "slog3", exposure: 0.3, temperature: 12, tint: -5, liftM: 0.02, gainR: 1.05 },
    ...{ gammaB: 1.1, offsetG: -0.01, contrast: 1.2, pivot: 0.45, curve: "0/0 0.5/0.58 1/1" },
    ...{ curveB: "0/0.02 1/0.97", saturation: 1.1, look: "warm-film", lookMix: 0.8 },
  });
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");
  expect(sha(cube(old, look))).toBe(
    "17a528913f55b4c2de44fd281d234d58a0c324a3ff1a549b50adc309f9c54fe0",
  );
  expect(sha(cube(grade({ gainR: 1.2, curve: "0/0 0.5/0.6 1/1" }), undefined, 17))).toBe(
    "08d1c5950fc4880fd08c0d1b6b3fd2176bc2f2792914718d7a3941c29f3ce5b2",
  );
});

test("a library LUT loads at any size, mixes by lutMix and fails loudly when missing", () => {
  const dir = mkdtempSync(join(tmpdir(), "grade-"));
  const luts = join(dir, "luts");
  const out = join(dir, "out");
  try {
    for (const d of [luts, out]) mkdirSync(d);
    // An inverting LUT, 5 points a side.
    const rows = [];
    for (let b = 0; b < 5; b++)
      for (let g = 0; g < 5; g++)
        for (let r = 0; r < 5; r++) rows.push([r, g, b].map((k) => 1 - k / 4).join(" "));
    writeFileSync(join(luts, "invert.cube"), `LUT_3D_SIZE 5\n${rows.join("\n")}\n`);
    const at = (g: Partial<Grade>) =>
      parseCube(readFileSync(gradeLut(grade(g), LOOKS, out, luts), "utf8"));
    expect([...at({ lut: "invert" }).data.slice(0, 3)]).toEqual([1, 1, 1]);
    const half = at({ lut: "invert", lutMix: 0.25 });
    expect(half.data[0]).toBeCloseTo(0.25, 6);
    // The library LUT runs before the look.
    const both = gradePixel(
      [0, 0, 0],
      grade({ lut: "invert", look: "faded" }),
      parseCube(readFileSync(join(LOOKS, "faded.cube"), "utf8")),
      at({ lut: "invert" }),
    );
    expect(both[0]).toBeLessThan(1);
    // Saved again under the same name, it bakes again.
    const first = gradeLut(grade({ lut: "invert" }), LOOKS, out, luts);
    const identity = ["0 0 0", "1 0 0", "0 1 0", "1 1 0", "0 0 1", "1 0 1", "0 1 1", "1 1 1"];
    writeFileSync(join(luts, "invert.cube"), `LUT_3D_SIZE 2\n${identity.join("\n")}\n`);
    expect(gradeLut(grade({ lut: "invert" }), LOOKS, out, luts)).not.toBe(first);
    expect(at({ lut: "invert" }).data[3]).toBeCloseTo(1 / 32, 6);
    // The finishing isn't in the LUT.
    expect(gradeLut(grade({ lut: "invert", grain: 0.5 }), LOOKS, out, luts)).toBe(
      gradeLut(grade({ lut: "invert" }), LOOKS, out, luts),
    );
    expect(() => gradeLut(grade({ lut: "gone" }), LOOKS, out, luts)).toThrow(/"gone".*gone\.cube/);
    expect(() => gradeLut(grade({ lut: "invert" }), LOOKS, out)).toThrow(/"invert"/);
    expect(() => gradeLut(grade({ lut: "../x" }), LOOKS, out, luts)).toThrow(/isn't a LUT name/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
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
  const looks = LOOKS;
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
    // Read as numbers (the match's clip), it stays on 16-bit RGB, as the reference is read (#574).
    expect(gradeFilter(none, "rec709")).toContain("format=yuv420p");
    expect(gradeFilter(none, "rec709", "", "trilinear", true)).not.toContain("yuv420p");
    expect(gradeFilter(none, "rec709", "", "trilinear", true)).toEndWith(":interp=trilinear");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every stage bakes the same bytes as before the faster bake (#619)", () => {
  // Hashes baked on staging 99eac89, before the loops lost their arrays and closures.
  const look = parseCube(readFileSync(join(LOOKS, "teal-orange.cube"), "utf8"));
  const lib = parseCube(readFileSync(join(LOOKS, "faded.cube"), "utf8"));
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");
  const primary = grade({
    ...{ input: "logc3", exposure: -0.4, temperature: -20, tint: 8, cdlSlopeR: 1.1 },
    ...{ cdlOffsetB: 0.02, cdlPowerG: 0.9, cdlSat: 0.8, liftB: -0.03, gammaM: 1.1 },
    ...{ gainG: 0.95, offsetM: 0.01, contrast: 1.15, highlights: -30, shadows: 25 },
    ...{ whites: 15, blacks: -20, curveR: "0/0.01 0.6/0.62 1/1", saturation: 1.2 },
    ...{ lut: "faded", lutMix: 0.5, look: "teal-orange", lookMix: 0.7 },
  });
  const secondary = grade({
    ...{ shadowA: 0.03, midB: -0.02, highA: -0.01, zoneBalance: 0.2, vibrance: 40 },
    ...{ hueHue: "0/0.5 0.3/0.6 1/0.5", hueSat: "0/1 0.5/0.7 1/1", hueLuma: "0.2/0.6" },
    ...{ lumaSat: "0/0.4 1/0.6", satSat: "0/0.5 1/0.45", exposure: 0.2 },
  });
  expect(sha(cube(primary, look, 33, lib))).toBe(
    "cb498b83c58f764f4f525efa8b050b6e44644398385675912379c0fd2e663544",
  );
  expect(sha(cube(secondary, undefined, 65))).toBe(
    "eeaa17977c9ddbd12019b3e94f9ed99afd737aaa324662e23314364cbcf2818e",
  );
});
