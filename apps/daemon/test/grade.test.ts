import { expect, test } from "bun:test";
import { GRADE_RANGES } from "@mockingbird/grade";
import { catalog } from "../src/effects/catalog.ts";
import { checkEffects } from "../src/effects/filters.ts";

test("effects lists grade with every setting", () => {
  const text = catalog();
  expect(text).toContain("grade (video):");
  for (const k of [...Object.keys(GRADE_RANGES), "input", "curve", "curveR", "look"])
    expect([k, text.includes(`    ${k}: `)]).toEqual([k, true]);
});

test("a grade's words get through the check and bad ones are refused", () => {
  const fx = [{ name: "grade", input: "slog3", curve: "0/0 0.5/0.6 1/1", liftM: 0.05 }];
  expect(checkEffects(fx, "fx")).toEqual(fx);
  expect(() => checkEffects([{ name: "grade", input: "dlog" }], "fx")).toThrow(
    "fx[0]: input must be one of",
  );
  expect(() => checkEffects([{ name: "grade", curve: "0/0 0.5" }], "fx")).toThrow("curve:");
  expect(() => checkEffects([{ name: "grade", gainR: 9 }], "fx")).toThrow("gainR must be from");
  expect(() => checkEffects([{ name: "grade", warmth: 1 }], "fx")).toThrow("isn't a grade setting");
  const masked = [{ name: "grade", exposure: 1, mask: { shape: "rect", w: 0.5, h: 0.5 } }];
  expect(checkEffects(masked, "fx")).toEqual(masked);
});
