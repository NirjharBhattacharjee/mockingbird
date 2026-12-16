import { expect, test } from "bun:test";
import { gradePixel } from "../src/bake.ts";
import { type BalanceResult, balance } from "../src/balance.ts";
import { checkGrade, GRADE_DEFAULTS } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { asLog, CASES, degrade, pristine } from "./scenes.ts";

const base = pristine();
const results = new Map<string, BalanceResult>();
const solved = (name: string) => {
  const r = results.get(name) ?? balance(degrade(base, CASES[name] ?? {}));
  results.set(name, r);
  return r;
};
const removed = (r: BalanceResult) => (r.before.total - r.after.total) / r.before.total;

test("auto-balance removes most of each defect's error (#575)", () => {
  const shares = Object.keys(CASES).map((name) => {
    const r = solved(name);
    expect([name, r.after.total < r.before.total]).toEqual([name, true]);
    expect(checkGrade(r.settings).ok).toBe(true);
    return removed(r);
  });
  // Measured: 80% on average, 32% at worst (underexposed: brightening it
  // pushes the lightest skin out of the skin locus, and it reads as a warm cast).
  expect(shares.reduce((a, b) => a + b) / shares.length).toBeGreaterThan(0.75);
  expect(Math.min(...shares)).toBeGreaterThan(0.3);
}, 60_000);

test("casts come out as temperature and tint, the black point as liftM, exposure as exposure (#575)", () => {
  const warm = solved("warm_tungsten");
  expect(warm.settings.temperature).toBeLessThan(0);
  expect(warm.after.whiteBalance).toBeLessThan(0.6 * warm.before.whiteBalance);
  expect(solved("cool_daylight").settings.temperature).toBeGreaterThan(0);
  expect(solved("green_led").settings.tint).toBeGreaterThan(0);
  expect(solved("milky_blacks").settings.liftM).toBeLessThan(0);
  expect(solved("underexposed").settings.exposure).toBeGreaterThan(0);
  expect(solved("overexposed").settings.exposure).toBeLessThan(0);
  expect(solved("washed_out").settings.saturation).toBeGreaterThan(1);
  expect(solved("flushed_skin").settings.hueHue).toBeTruthy();
}, 60_000);

test("a balanced scene is left almost as it was (#575)", () => {
  const r = balance(base);
  const g = { ...GRADE_DEFAULTS, ...r.settings };
  let most = 0;
  for (let i = 0; i < base.rgb.length; i += 30) {
    const c = [base.rgb[i], base.rgb[i + 1], base.rgb[i + 2]] as V3;
    const out = gradePixel(c, g);
    most = Math.max(most, ...out.map((v, k) => Math.abs(v - (c[k] as number))));
  }
  expect(most).toBeLessThan(0.1);
});

test("on log footage only the white balance and skin are fitted (#575, #577)", () => {
  const r = balance(asLog(base, "slog3"));
  expect(r.footage.kind).toBe("log");
  expect(r.skipped).toEqual(["black point", "exposure", "saturation"]);
  expect(r.settings.exposure).toBeUndefined();
  // Read through its input, the same frames are Rec.709 and get the tone stages too.
  expect(balance(asLog(base, "slog3"), "slog3").skipped).toEqual([]);
});
