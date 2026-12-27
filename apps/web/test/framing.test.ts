import { expect, test } from "bun:test";
import type { Timeline } from "@mockingbird/wire";
import { viewsOf } from "../src/lib/framing.ts";

const left = { x: 0, y: 0, w: 0.5, h: 1 };
const split = (aspect?: number) =>
  ({ clips: [], split: { top: left, bottom: left, aspect } }) as unknown as Timeline;

test("a split clip of another shape is cut to the first clip's shape before its areas (#633)", () => {
  // A 16:9 clip after a 4:3 first one: the engine crops it to 4:3 around its middle
  // (x 0.125 to 0.875), and the left half of that, filled into a 1080x960 half, is 0.375 wide.
  const crop = viewsOf(split(4 / 3), 0, 9 / 16, 16 / 9)?.[0]?.crop;
  expect(crop?.x).toBeCloseTo(0.125, 5);
  expect(crop?.w).toBeCloseTo(0.375, 5);
  expect(crop?.y).toBeCloseTo((1 - 0.5926) / 2, 3);
  // A clip of the first one's shape is as before.
  expect(viewsOf(split(16 / 9), 0, 9 / 16, 16 / 9)).toEqual(viewsOf(split(), 0, 9 / 16, 16 / 9));
  expect(viewsOf(split(), 0, 9 / 16, 16 / 9)?.[0]?.crop.x).toBe(0);
});

test("a `contain` clip's still is its whole picture, boxed in the render's shape (#977)", () => {
  const tl = (clip: object) =>
    ({ clips: [{ id: "c1", start: 0, length: 2, from: 0, ...clip }] }) as unknown as Timeline;
  const [view] = viewsOf(tl({ fit: "contain" }), 0, 9 / 16, 16 / 9) ?? [];
  expect(view?.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  expect(view?.box.h).toBeCloseTo((9 / 16) ** 2, 5);
  expect(view?.box.y).toBeCloseTo((1 - (9 / 16) ** 2) / 2, 5);
  expect(view?.around).toBe("#000000");
  const zoomed = viewsOf(tl({ fit: "contain", zoom: 2, background: "#101010" }), 0, 1, 2)?.[0];
  expect(zoomed?.crop).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  expect(zoomed?.around).toBe("#101010");
});
