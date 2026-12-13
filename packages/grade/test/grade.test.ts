import { expect, test } from "bun:test";
import { checkGrade, GRADE_DEFAULTS, GRADE_RANGES } from "../src/index.ts";

test("an empty grade is the identity, and every range holds its default", () => {
  const r = checkGrade({});
  expect(r).toEqual({ ok: true, grade: GRADE_DEFAULTS });
  for (const [k, { min, max, default: d }] of Object.entries(GRADE_RANGES))
    expect([k, d >= min && d <= max]).toEqual([k, true]);
  expect(GRADE_DEFAULTS.liftM).toBe(0);
  expect(GRADE_DEFAULTS.gainB).toBe(1);
  expect(Object.keys(GRADE_RANGES)).toContain("offsetG");
});

test("a grade keeps what it sets and fills in the rest", () => {
  const r = checkGrade({
    input: "slog3",
    exposure: 1.5,
    gainR: 1.1,
    curve: "0/0 0.5/0.58 1/1",
    look: "punchy",
  });
  if (!r.ok) throw new Error(r.error);
  expect(r.grade).toMatchObject({
    input: "slog3",
    exposure: 1.5,
    gainR: 1.1,
    saturation: 1,
    lookMix: 1,
  });
});

test.each([
  [{ exposure: 6 }, "exposure"],
  [{ saturation: "1" }, "saturation"],
  [{ contrast: Number.NaN }, "contrast"],
  [{ input: "dlog" }, "input"],
  [{ look: "sepia" }, "look"],
  [{ curve: "0/0 0.5/0.5 0.4/0.6" }, "curve"],
  [{ curveG: "0/0 1.5/1" }, "curveG"],
  [{ curveR: Array.from({ length: 17 }, (_, i) => `${i / 20}/0.5`).join(" ") }, "curveR"],
  [{ exposur: 1 }, "exposur"],
  [{ toString: 1 }, "toString"],
  [{ constructor: 2 }, "constructor"],
  [JSON.parse('{"__proto__": 3}'), "__proto__"],
  [null, "object"],
])("%j is refused", (raw, word) => {
  const r = checkGrade(raw);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toContain(word);
});
