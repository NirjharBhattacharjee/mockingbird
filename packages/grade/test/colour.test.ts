import { expect, test } from "bun:test";
import {
  deltaE2000,
  displayToLab,
  displayToOklab,
  fromLch,
  hueDelta,
  isSkin,
  isSkinRgb,
  linearToOklab,
  oklabToDisplay,
  oklabToLinear,
  SKIN_HUE,
  toLch,
  zoneWeights,
} from "../src/colour.ts";
import type { V3 } from "../src/inputs.ts";

test("Oklab: white is L 1 with no colour, and colours come back as they went in", () => {
  const [L, a, b] = displayToOklab([1, 1, 1]);
  expect(L).toBeCloseTo(1, 4);
  expect(Math.abs(a) + Math.abs(b)).toBeLessThan(1e-4);
  for (const c of [
    [0.2, 0.5, 0.8],
    [1, 0, 0],
    [0.05, 0.05, 0.04],
  ] as V3[]) {
    // In light: the display signal's 1/2.4 power magnifies a 1e-8 error near black.
    const back = oklabToLinear(linearToOklab(c));
    for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(c[i] as number, 6);
    expect(oklabToDisplay(displayToOklab(c))[0]).toBeCloseTo(c[0], 3);
  }
  const lch = toLch([0.6, 0.05, -0.05]);
  expect(lch[2]).toBeCloseTo(315, 6);
  expect(fromLch(lch)[1]).toBeCloseTo(0.05, 9);
  expect(hueDelta(350, 10)).toBe(20);
  expect(hueDelta(10, 350)).toBe(-20);
});

// Sharma, Wu and Dalal (2005), table 1: pairs 1, 7, 17, 25 and 34. metrics.test.ts has the other 29.
test.each([
  [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
  [[50, 0, 0], [50, -1, 2], 2.3669],
  [[50, 2.5, 0], [73, 25, -18], 27.1492],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
] as [V3, V3, number][])("CIEDE2000 %j against %j is %d", (a, b, want) => {
  expect(deltaE2000(a, b)).toBeCloseTo(want, 4);
  expect(deltaE2000(b, a)).toBeCloseTo(want, 4);
});

test("CIELAB: white is L 100, and the zones always add to 1", () => {
  expect(displayToLab([1, 1, 1])[0]).toBeCloseTo(100, 3);
  for (const L of [0, 0.2, 0.57, 1])
    for (const balance of [-1, 0, 0.5]) {
      const w = zoneWeights(L, balance);
      expect(w[0] + w[1] + w[2]).toBeCloseTo(1, 12);
    }
  expect(zoneWeights(0)).toEqual([1, 0, 0]);
  expect(zoneWeights(1)).toEqual([0, 0, 1]);
  // Above 0, more of a mid grey counts as highlights.
  expect(zoneWeights(0.5, 1)[2]).toBeGreaterThan(zoneWeights(0.5)[2]);
});

test("skin sits on the vectorscope's skin-tone line, and grey and sky aren't skin", () => {
  // 123° on a Rec.709 vectorscope, luma 0.6, chroma 0.1.
  const t = (123 * Math.PI) / 180;
  const [cb, cr] = [0.1 * Math.cos(t), 0.1 * Math.sin(t)];
  const c: V3 = [0.6 + 1.5748 * cr, 0.6 - 0.1873 * cb - 0.4681 * cr, 0.6 + 1.8556 * cb];
  const lab = displayToOklab(c);
  expect(Math.abs(hueDelta(SKIN_HUE, toLch(lab)[2]))).toBeLessThan(1);
  expect(isSkin(lab)).toBe(true);
  expect(isSkin(displayToOklab([0.5, 0.5, 0.5]))).toBe(false);
  expect(isSkin(displayToOklab([0.4, 0.6, 0.9]))).toBe(false);
});

/** Skin under neutral light, light to dark, and two flushed; then warm things that aren't skin (#576). */
const SKIN: V3[] = [
  [0.95, 0.82, 0.74],
  [0.86, 0.68, 0.58],
  [0.8, 0.62, 0.5],
  [0.72, 0.53, 0.43],
  [0.63, 0.45, 0.34],
  [0.55, 0.38, 0.29],
  [0.45, 0.31, 0.23],
  [0.36, 0.24, 0.18],
  [0.22, 0.15, 0.12],
  [0.6, 0.41, 0.39], // flushed
  [0.85, 0.58, 0.52], // flushed, light
  [0.78, 0.5, 0.44], // sunburnt
];
const NOT_SKIN: Record<string, V3> = {
  "varnished wood": [0.55, 0.34, 0.16],
  terracotta: [0.7, 0.35, 0.22],
  amber: [0.85, 0.62, 0.1],
  pine: [0.8, 0.62, 0.38],
  oak: [0.6, 0.42, 0.22],
  sand: [0.86, 0.76, 0.58],
  "wet sand": [0.66, 0.56, 0.4],
  khaki: [0.76, 0.69, 0.51],
  "brown sign": [0.45, 0.26, 0.12],
  cardboard: [0.7, 0.55, 0.38],
};

test("skin is the YCbCr skin locus: skin tones kept, wood, sand, khaki and amber left out (#576)", () => {
  const kept = SKIN.filter(isSkinRgb).length / SKIN.length;
  const rejected = Object.values(NOT_SKIN).filter((c) => !isSkinRgb(c)).length / 10;
  // Measured: 10 of 12 skin kept (the light flushed and the sunburnt fall just
  // outside), 9 of 10 others left out (a dark brown sign sits on the locus).
  // The OkLCh box before kept 11 and left out 7.
  expect(kept).toBeGreaterThanOrEqual(10 / 12);
  expect(rejected).toBeGreaterThanOrEqual(9 / 10);
  for (const name of ["varnished wood", "terracotta", "sand", "khaki", "amber"])
    expect(isSkinRgb(NOT_SKIN[name] as V3)).toBe(false);
  // The Oklab form agrees, and too dark or too bright has no skin.
  for (const c of SKIN) expect(isSkin(displayToOklab(c))).toBe(isSkinRgb(c));
  expect(isSkinRgb([0.12, 0.08, 0.06])).toBe(false);
});
