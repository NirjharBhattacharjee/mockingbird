import { afterEach, expect, test } from "bun:test";
import { GRADE_DEFAULTS, GRADE_RANGES, type GradeNumber } from "@mockingbird/wire";
import { pageOf } from "../src/components/colour/views.tsx";
import {
  changed,
  curveAt,
  curveText,
  gradeOp,
  noPicture,
  points,
  puckOf,
  puckToRgb,
  rgbToPuck,
  round,
  sourceAt,
  stillAt,
  stills,
  typedNumber,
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

test("a wheel's puck keeps a move on all three channels (#558)", () => {
  // The agent lifted R, G and B together: the puck sits at the centre, and moving it keeps that.
  const lifted = { ...GRADE_DEFAULTS, liftR: 0.05, liftG: 0.05, liftB: 0.05 };
  expect(puckOf(lifted, "lift")).toEqual([0, 0]);
  const moved = { ...lifted, ...wheelAt("lift", 0.5, 0, lifted) };
  const mean = (moved.liftR + moved.liftG + moved.liftB) / 3;
  expect(mean).toBeCloseTo(0.05, 2);
  expect(moved.liftR).toBeGreaterThan(moved.liftG);
  expect(puckOf(moved, "lift")[0]).toBeCloseTo(0.5, 1);
  // Centring it takes the colour off and leaves the brightness.
  expect(wheelAt("lift", 0, 0, moved)).toEqual({ liftR: 0.05, liftG: 0.05, liftB: 0.05 });
  // However many moves a drag has.
  let g = lifted;
  for (let n = 0; n < 500; n++)
    g = { ...g, ...wheelAt("lift", Math.cos(n) * 0.6, Math.sin(n * 1.7) * 0.6, g) };
  expect(wheelAt("lift", 0, 0, g)).toEqual({ liftR: 0.05, liftG: 0.05, liftB: 0.05 });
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

test("levels draw a line for each channel at its peak, shaded softly under it", () => {
  // A picture all red 200: red peaks at 200 of 255, green and blue at 0.
  const src = { data: new Uint8ClampedArray(64 * 4), width: 64, height: 1 };
  for (let i = 0; i < 64; i++) src.data.set([200, 0, 0, 255], i * 4);
  const W = 256;
  const H = 100;
  const out = { data: new Uint8ClampedArray(W * H * 4), width: W, height: H };
  drawScope("levels", src, out);
  const red = (x: number, y: number) => out.data[(y * W + x) * 4] as number;
  const column = (x: number) => Array.from({ length: H }, (_, y) => red(x, y));
  // Over 200: a bright line, a soft shade under it to the bottom, nothing above.
  const at = column(200);
  const top = at.findIndex((v) => v > 0);
  expect(top).toBeGreaterThan(0);
  expect(at[top]).toBeGreaterThan(150);
  expect(at[H - 1]).toBeGreaterThan(20);
  expect(at[H - 1]).toBeLessThan(at[top] as number);
  // Where no pixel is, nothing but the line along the bottom.
  expect(Math.max(...column(120).slice(0, H - 1))).toBe(0);
  // Green's peak is at the dark end, at the top: every channel is scaled to the highest.
  expect(out.data[(1 * W + 0) * 4 + 1]).toBeGreaterThan(150);
  // The theme's colours shade it; the line stays pure red.
  const blue = { data: new Uint8ClampedArray(W * H * 4), width: W, height: H };
  drawScope("levels", src, blue, [
    [0, 0, 255],
    [0, 0, 255],
    [0, 0, 255],
  ]);
  expect(blue.data[((H - 1) * W + 200) * 4 + 2]).toBeGreaterThan(20);
  expect(blue.data[(top * W + 200) * 4]).toBeGreaterThan(150);
});

test("a Colour page saved before the five opens on the page it went to", () => {
  expect(pageOf("tone")).toBe("basic");
  expect(pageOf("zones")).toBe("wheels");
  expect(pageOf("cdl")).toBe("wheels");
  expect(pageOf("secondary")).toBe("curves");
  expect(pageOf("finish")).toBe("finish");
  expect(pageOf("match")).toBe("match");
  expect(pageOf(undefined)).toBe("basic");
  expect(pageOf("nonsense")).toBe("basic");
});

test("the still is of the moment under the playhead, to a tenth, inside the clip", () => {
  const c = { start: 10, from: 3, to: 8, speed: 2 };
  expect(sourceAt(c, 10)).toBe(3);
  expect(sourceAt(c, 11.234)).toBe(5.5);
  // Before the clip, or past its end, it stays on the clip's own frames.
  expect(sourceAt(c, 2)).toBe(3);
  expect(sourceAt(c, 20)).toBe(7.9);
  expect(sourceAt({ start: 0 }, 1.26)).toBe(1.3);
  // With no `to`, past the timeline's end it stays inside the clip's length.
  expect(sourceAt({ start: 4, from: 1, length: 2 }, 9)).toBe(2.9);
  (globalThis as { location?: unknown }).location ??= { origin: "http://x" };
  expect(stillAt("/api/threads/t/still?file=a.mp4&t=3", 5.5)).toBe(
    "/api/threads/t/still?file=a.mp4&t=5.5",
  );
  // A still with no time (the fake's canned frame) is left alone.
  expect(stillAt("data:image/png;base64,AAAA", 5)).toBe("data:image/png;base64,AAAA");
});

test("a colour number field takes a decimal comma, holds it to the range, and says why it refuses", () => {
  expect(typedNumber("1,5", -4, 4)).toBe(1.5);
  expect(typedNumber(" .5 ", -4, 4)).toBe(0.5);
  expect(typedNumber("9", -4, 4)).toBe(4);
  expect(typedNumber("-9", -4, 4)).toBe(-4);
  expect(typedNumber("0.12345", -4, 4)).toBe(0.123);
  for (const bad of ["abc", "", "  ", "Infinity", "NaN", "1e3", "1,2,3"]) {
    expect(typedNumber(bad, -4, 4)).toBe("That isn't a number. Type one from -4 to 4.");
  }
});

test("every setting moves by its slider's fine step, a 2000th of its range (#956)", () => {
  for (const k of Object.keys(GRADE_RANGES) as GradeNumber[]) {
    const { min, max, default: d } = GRADE_RANGES[k];
    const step = (max - min) / 2000;
    const by = d + step > max ? -step : step;
    expect({ k, moved: round(k, d + by) !== d }).toEqual({ k, moved: true });
    expect({ k, moved: typedNumber((d + by).toFixed(7), min, max) !== d }).toEqual({
      k,
      moved: true,
    });
  }
  expect(round("halationRadius", 0.008245)).toBe(0.00825);
  expect(round("temperature", 18.347)).toBe(18.3);
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(globalThis, "location");
});

test("a still the engine has no frame for says the clip has no picture; other failures don't", async () => {
  Object.assign(globalThis, { location: { origin: "http://x" } });
  const fail = async (status: number) => {
    globalThis.fetch = (async () =>
      Response.json({ error: "No." }, { status })) as unknown as typeof fetch;
    return stills.get("/api/threads/t/still?file=a.mp4&t=0", undefined, 160).catch((e) => e);
  };
  for (const status of [400, 404]) expect(noPicture(await fail(status))).toBe(true);
  expect(noPicture(await fail(500))).toBe(false);
  expect(noPicture(new Error("offline"))).toBe(false);
});
