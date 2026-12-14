import { expect, test } from "bun:test";
import { cube, parseCube } from "../src/bake.ts";
import {
  checkGrade,
  correction,
  FINISH_AMOUNTS,
  FINISH_KEYS,
  GRADE_ABOUT,
  GRADE_DEFAULTS,
  GRADE_RANGES,
  MATCH_DEFAULTS,
  MATCH_RANGES,
} from "../src/index.ts";

test("every setting says what it does, and every finishing one has a range", () => {
  for (const k of Object.keys(GRADE_DEFAULTS))
    expect([k, typeof GRADE_ABOUT[k as keyof typeof GRADE_ABOUT]]).toEqual([k, "string"]);
  expect(Object.keys(GRADE_ABOUT).sort()).toEqual(Object.keys(GRADE_DEFAULTS).sort());
  for (const k of FINISH_KEYS) expect(Object.keys(GRADE_RANGES)).toContain(k);
  for (const k of FINISH_AMOUNTS) expect([k, GRADE_DEFAULTS[k]]).toEqual([k, 0]);
});

test("the new settings at their defaults still bake an exact identity", () => {
  const lut = parseCube(cube(GRADE_DEFAULTS, undefined, 5));
  for (let i = 0; i < 5 ** 3; i++) {
    const want = [i % 5, Math.floor(i / 5) % 5, Math.floor(i / 25)].map((k) => k / 4);
    expect([...lut.data.slice(i * 3, i * 3 + 3)]).toEqual(want);
  }
});

test("the new words are checked", () => {
  const ok = checkGrade({ hueSat: "0/0.5 0.12/0.7 1/0.5", lut: "match-0123abcd4567", grain: 0.3 });
  if (!ok.ok) throw new Error(ok.error);
  expect(ok.grade).toMatchObject({ hueSat: "0/0.5 0.12/0.7 1/0.5", lut: "match-0123abcd4567" });
  for (const [raw, word] of [
    [{ lut: "../etc/passwd" }, "lut"],
    [{ lut: "My LUT" }, "lut"],
    [{ lut: 3 }, "lut"],
    [{ hueHue: "0/0.5 0.5" }, "hueHue"],
    [{ satSat: "0/2" }, "satSat"],
    [{ vibrance: 101 }, "vibrance"],
    [{ cdlSlopeM: 1 }, "cdlSlopeM"],
    [{ halationRadius: 0.5 }, "halationRadius"],
  ] as const) {
    const r = checkGrade(raw);
    expect([word, r.ok]).toEqual([word, false]);
    if (!r.ok) expect(r.error).toContain(word);
  }
});

test("a match reads the clip through its input and light only, and its options default in range", () => {
  const g = {
    ...GRADE_DEFAULTS,
    input: "slog3" as const,
    exposure: 1,
    tint: 5,
    contrast: 1.4,
    grain: 0.2,
  };
  expect(correction(g)).toEqual({ ...GRADE_DEFAULTS, input: "slog3", exposure: 1, tint: 5 });
  for (const [k, { min, max, default: d }] of Object.entries(MATCH_RANGES)) {
    expect([k, d >= min && d <= max]).toEqual([k, true]);
    expect(MATCH_DEFAULTS[k as keyof typeof MATCH_RANGES]).toBe(d);
  }
  expect(MATCH_DEFAULTS.mode).toBe("editable");
});
