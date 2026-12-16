import { expect, test } from "bun:test";
import { gradePixel } from "../src/bake.ts";
import { balance, scaleBalance, skinBump } from "../src/balance.ts";
import { checkGrade, GRADE_DEFAULTS } from "../src/index.ts";
import type { V3 } from "../src/inputs.ts";
import { asLog, CASES, degrade, pristine, scoreScenes } from "./scenes.ts";

const base = pristine();
// The same scores `bun run bench:colour` prints.
const scores = scoreScenes();
const solved = (name: string) => {
  const s = scores.find((x) => x.name === name);
  if (!s) throw new Error(`no scene ${name}`);
  return s.result;
};

test("auto-balance removes most of each defect's error (#575, #578)", () => {
  for (const { name, result } of scores) {
    expect([name, result.after.total < result.before.total]).toEqual([name, true]);
    expect(checkGrade(result.settings).ok).toBe(true);
  }
  const shares = scores.map((s) => s.removed);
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
  expect(balance(asLog(base, "slog3"), { input: "slog3" }).skipped).toEqual([]);
});

test("balance reads the clip through its grade and adds to it, nothing applied twice (#575)", () => {
  // A balanced clip whose grade already brightens it a stop: balance takes the stop back.
  const bright = balance(base, { exposure: 1 });
  expect(bright.settings.exposure).toBeLessThan(0.5);
  expect(bright.after.exposure).toBeLessThan(bright.before.exposure);
  // A red gain the grade has, and the clip doesn't need, is taken back toward 1, as a reset.
  const red = balance(base, { gainR: 1.3 });
  expect(red.settings.gainR).toBeLessThan(1.2);
  // A warm cast on top of the grade's own temperature: the fit adds to it.
  const warm = degrade(base, CASES.warm_tungsten as NonNullable<(typeof CASES)["warm_tungsten"]>);
  const t = balance(warm, { temperature: -10 }).settings.temperature;
  expect(t).toBeLessThan(-10);
  // A hue curve in the grade is kept: the skin stage is held back.
  const flushed = degrade(base, CASES.flushed_skin as NonNullable<(typeof CASES)["flushed_skin"]>);
  const curved = balance(flushed, { hueHue: "0.1/0.55 0.2/0.5" });
  expect(curved.settings.hueHue).toBeUndefined();
  expect(curved.skipped).toContain("skin");
}, 60_000);

test("strength takes a balance back toward the clip's grade; a skin bump stays in range (#575)", () => {
  const s = scaleBalance(
    { exposure: 1, temperature: -20, hueHue: "0.1/0.5 0.2/0.3" },
    { exposure: 0.5 },
    0.5,
  );
  expect(s).toEqual({ exposure: 0.75, temperature: -10, hueHue: "0.1/0.5 0.2/0.4" });
  for (const p of (skinBump(0, 180)?.(1.5).hueHue ?? "").split(" ")) {
    const y = Number(p.split("/")[1]);
    expect(y >= 0 && y <= 1).toBe(true);
  }
});
