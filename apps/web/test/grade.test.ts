import { expect, test } from "bun:test";
import { GRADE_DEFAULTS } from "@mockingbird/wire";
import {
  changed,
  curveAt,
  curveText,
  gradeOp,
  points,
  puckOf,
  puckToRgb,
  rgbToPuck,
  wheelAt,
} from "../src/lib/grade.ts";
import { chroma, drawScope, luma } from "../src/lib/scopes.ts";

test("the grade op sends only what's changed, and null for the identity", () => {
  expect(gradeOp("c1", GRADE_DEFAULTS)).toEqual({ op: "grade", id: "c1", grade: null });
  const g = { ...GRADE_DEFAULTS, input: "slog3" as const, look: "faded" as const, exposure: 0.5 };
  expect(changed(g)).toEqual({ input: "slog3", look: "faded", exposure: 0.5 });
});

test("a wheel's puck and its channels go both ways, and red is to the right", () => {
  const [r, g, b] = puckToRgb(1, 0);
  expect(r).toBeGreaterThan(0);
  expect(g).toBeCloseTo(b, 9);
  expect(r + g + b).toBeCloseTo(0, 9);
  for (const [x, y] of [
    [0.3, -0.4],
    [-0.7, 0.1],
  ] as const) {
    const [px, py] = rgbToPuck(...puckToRgb(x, y));
    expect(px).toBeCloseTo(x, 9);
    expect(py).toBeCloseTo(y, 9);
  }
  const graded = { ...GRADE_DEFAULTS, ...wheelAt("gain", 0.5, 0.2) };
  const [x, y] = puckOf(graded, "gain");
  expect(x).toBeCloseTo(0.5, 1);
  expect(y).toBeCloseTo(0.2, 1);
});

test("curves read and write as ffmpeg's points, and stay between them", () => {
  expect(points("")).toEqual([
    [0, 0],
    [1, 1],
  ]);
  expect(curveText(points(""))).toBe("");
  const ps = points("0/0 0.5/0.6 1/1");
  expect(curveText(ps)).toBe("0/0 0.5/0.6 1/1");
  expect(curveAt(ps, 0.5)).toBeCloseTo(0.6, 9);
  for (let x = 0; x <= 1; x += 0.05) {
    const y = curveAt(ps, x);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(1);
  }
});

test("a scope puts a pixel where its level says", () => {
  const px = (r: number, g: number, b: number) => ({
    data: new Uint8ClampedArray([r, g, b, 255]),
    width: 1,
    height: 1,
  });
  const out = { data: new Uint8ClampedArray(10 * 101 * 4), width: 10, height: 101 };
  // White sits on the top line of a waveform, black on the bottom.
  drawScope("waveform", px(255, 255, 255), out);
  expect(out.data[1]).toBeGreaterThan(0);
  drawScope("waveform", px(0, 0, 0), out);
  expect(out.data[100 * 10 * 4 + 1]).toBeGreaterThan(0);
  expect(luma(255, 255, 255)).toBeCloseTo(1, 9);
  // Grey has no colour; red leans to +Cr.
  expect(chroma(128, 128, 128).map((v) => Math.abs(v) < 1e-9)).toEqual([true, true]);
  expect(chroma(255, 0, 0)[1]).toBeGreaterThan(0.4);
});
