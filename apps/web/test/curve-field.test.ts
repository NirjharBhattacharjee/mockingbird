import { expect, test } from "bun:test";
import {
  colsIn,
  createField,
  type Field,
  fieldColour,
  HEIGHT,
  type Line,
  movedTo,
  offOf,
  PAD,
  placeOf,
  pointAt,
  ROWS,
  readAt,
  type Shown,
  widthOf,
} from "../src/lib/curve-field.ts";
import { curveAt, type Point, points } from "../src/lib/grade.ts";
import { CELL } from "../src/lib/pixels.ts";

const COLS = 101;
const FIRST = PAD + CELL / 2;
const MIDDLE = PAD + HEIGHT / 2;

const light = (curve = "", others: Line[] = []): Shown => ({
  k: "curve",
  flat: false,
  wrap: false,
  ps: points(curve),
  others,
});
const flat = (curve = ""): Shown => ({
  k: "hueSat",
  flat: true,
  wrap: true,
  ps: points(curve, true),
  others: [],
});
const showing = (s: Shown, cols = COLS): Field => {
  const field = createField(cols, () => 0.3);
  field.show(s);
  return field;
};
/** Steps until it sleeps, and says how many it took. */
const sleep = (field: Field, from = 0, still = false) => {
  let n = 0;
  while (field.step(from + (n * 1000) / 60, still))
    if (++n > 2000) throw new Error("it never sleeps");
  return n;
};
const rest = (field: Field) => Object.values(field.out).map((a) => [...a]);
/** The rows each column's line goes through, from the pixels that are as lit as can be. */
const lineOf = ({ cols, out }: Field) =>
  Array.from({ length: cols }, (_, c) =>
    Array.from({ length: ROWS }, (_, r) => r).filter(
      (r) => out.a[r * cols + c] === 1 && out.w[r * cols + c] === 0.5,
    ),
  );

test("the columns that fit are odd, and at least three", () => {
  expect(colsIn(405)).toBe(101);
  expect(colsIn(404)).toBe(101);
  // A width worked out from the screen's pixels can be a hair short.
  expect(colsIn(403.9999999)).toBe(101);
  expect(colsIn(403)).toBe(99);
  expect(colsIn(0)).toBe(3);
  expect(widthOf(101)).toBe(404);
});

test("a place on the canvas and what it stands for go both ways, at any width", () => {
  for (const cols of [3, 41, 101, 257]) {
    const right = PAD + widthOf(cols) - CELL / 2;
    for (const isFlat of [false, true]) {
      for (const x of [0, 0.013, 0.31, 0.5, 0.77, 1]) {
        for (const off of [-0.5, -0.21, 0, 0.08, 0.5]) {
          const p = pointAt(isFlat, x, off);
          const at = placeOf(cols, isFlat, p);
          const read = readAt(cols, at);
          expect(read.x).toBeCloseTo(x, 9);
          expect(read.off).toBeCloseTo(offOf(isFlat, p), 9);
          placeOf(cols, isFlat, pointAt(isFlat, read.x, read.off)).forEach((n, i) => {
            expect(n).toBeCloseTo(at[i] as number, 9);
          });
        }
      }
      // The ends are on the middle of the first and the last pixel.
      const [a, b] = points("", isFlat) as [Point, Point];
      expect(placeOf(cols, isFlat, a)).toEqual([FIRST, MIDDLE]);
      expect(placeOf(cols, isFlat, b)).toEqual([right, MIDDLE]);
    }
    // Outside the field is its nearest edge.
    expect(readAt(cols, [-50, -50])).toEqual({ x: 0, off: 0.5 });
    expect(readAt(cols, [5000, 5000])).toEqual({ x: 1, off: -0.5 });
  }
});

test("an untouched curve, light or flat, lies on the middle row", () => {
  for (const s of [light(), flat()]) {
    const field = showing(s);
    expect(field.step(0)).toBe(false);
    expect(lineOf(field)).toEqual(Array.from({ length: COLS }, () => [(ROWS - 1) / 2]));
    field.cells.forEach((c, j) => {
      if (field.out.w[j]) expect(field.out.y[j]).toBeCloseTo(MIDDLE, 4);
      expect(field.out.x[j]).toBe(c.x);
    });
  }
});

test("a light point more than half the range from no change shows at the edge and keeps its value", () => {
  const p: Point = [0.1, 0.95];
  expect(offOf(false, p)).toBeCloseTo(0.85, 9);
  expect(placeOf(COLS, false, p)[1]).toBe(FIRST);
  expect(pointAt(false, 0.1, offOf(false, p))).toEqual(p);
  // Moving another point leaves it as it was.
  const moved = movedTo([[0, 0], p, [0.5, 0.5], [1, 1]], 2, 0.6, 0.1, { flat: false, wrap: false });
  expect(moved[1]).toEqual(p);
  // Its line runs along the top.
  const field = showing(light("0/0 0.1/0.95 1/1"));
  field.step(0);
  expect(lineOf(field)[10]).toEqual([0]);
});

test("a point moves between its neighbours, and the ends keep their x", () => {
  const o = { flat: false, wrap: false };
  const ps: Point[] = [
    [0, 0],
    [0.3, 0.4],
    [0.6, 0.6],
    [1, 1],
  ];
  const was = JSON.stringify(ps);
  const at = (i: number, x: number, off: number) => movedTo(ps, i, x, off, o)[i] as Point;
  expect(at(0, 0.5, 0.2)).toEqual([0, 0.2]);
  expect(at(3, 0.5, -0.2)).toEqual([1, 0.8]);
  expect(at(1, 0.4, 0.1)).toEqual([0.4, 0.5]);
  expect(at(1, 0.9, 0)[0]).toBeCloseTo(0.59, 9);
  expect(at(1, -1, 0)[0]).toBeCloseTo(0.01, 9);
  // Held to 0 to 1.
  expect(at(0, 0, -0.3)).toEqual([0, 0]);
  expect(at(2, 0.9, 0.5)).toEqual([0.9, 1]);
  expect(JSON.stringify(ps)).toBe(was);

  // Typed closer together than a drag can bring them, a point has no room to go sideways.
  const tight: Point[] = [
    [0, 0],
    [0.5, 0.5],
    [0.505, 0.5],
    [0.51, 0.5],
    [1, 1],
  ];
  expect(movedTo(tight, 2, 0.9, 0, o)[2]).toEqual([0.505, 0.505]);
});

test("the two ends of a curve that wraps move together", () => {
  const ps = points("0/0.5 0.4/0.7 1/0.5", true);
  const o = { flat: true, wrap: true };
  for (const i of [0, 2]) {
    expect(movedTo(ps, i, 0.3, 0.2, o)).toEqual([
      [0, 0.7],
      [0.4, 0.7],
      [1, 0.7],
    ]);
  }
  expect(movedTo(ps, 1, 0.3, -0.2, o)).toEqual([
    [0, 0.5],
    [0.3, 0.3],
    [1, 0.5],
  ]);
  expect(movedTo(ps, 0, 0, 0.2, { flat: true, wrap: false })[2]).toEqual([1, 0.5]);
});

test("a line has no gap, however steep it is", () => {
  const steep = "0/0.5 0.3/0.02 0.33/0.98 0.36/0.1 0.5/0.5 0.7/0.9 1/0.5";
  for (const s of [flat(steep), light("0/0.4 0.2/0 0.22/0.6 0.6/0.61 0.62/0.2 1/0.7")]) {
    for (const cols of [41, 101, 201]) {
      const field = showing(s, cols);
      field.step(0);
      const line = lineOf(field);
      expect(line.every((rows) => rows.length > 0)).toBe(true);
      for (let c = 1; c < cols; c++) {
        const [a, b] = [line[c - 1] as number[], line[c] as number[]];
        // The nearest two of neighbouring columns touch, at a corner at least.
        const apart = Math.max(Math.min(...b) - Math.max(...a), Math.min(...a) - Math.max(...b));
        expect(apart).toBeLessThanOrEqual(1);
        expect(Math.max(...b) - Math.min(...b)).toBe(b.length - 1);
      }
    }
  }
});

test("the untouched field is the same left and right, and top and bottom", () => {
  const field = showing(light());
  field.step(0);
  const { a, w } = field.out;
  for (const strong of [a, w]) {
    for (let r = 0; r < ROWS; r++) {
      const row = [...strong.slice(r * COLS, (r + 1) * COLS)];
      expect(row.toReversed()).toEqual(row);
      const below = ROWS - 1 - r;
      expect([...strong.slice(below * COLS, (below + 1) * COLS)]).toEqual(row);
    }
  }
  // It reaches both tips, and its four corners are bare.
  expect(a[20 * COLS]).toBe(1);
  expect(a[0]).toBe(0);
  expect(a[(COLS - 1) / 2]).toBeGreaterThan(0.1);
});

test("another curve's line shows where the edited one's isn't", () => {
  const red: Line = { k: "curveR", flat: false, wrap: false, ps: points("0/0.2 1/1") };
  const field = showing(light("", [red]));
  field.step(0);
  const { other, a } = field.out;
  // At the left it's 0.2 up, at the right it's under the edited one.
  expect(other[12 * COLS]).toBe(1);
  expect(a[12 * COLS]).toBeGreaterThanOrEqual(0.72 - 1e-6);
  expect(other[20 * COLS + COLS - 1]).toBe(0);
  field.show(light());
  expect(other.every((n) => n === 0)).toBe(true);
});

const CURVE = "0/0 0.22/0.13 0.5/0.53 0.76/0.87 1/1";
/** As a pointer crosses it, drags a point, lets go and leaves. */
const played = (field: Field, still = false) => {
  for (let n = 0; n < 10; n++) {
    field.over(180 + n * 4, MIDDLE);
    field.step(n * 16, still);
  }
  field.grab(216, MIDDLE);
  for (let n = 0; n < 10; n++) field.step(160 + n * 16, still);
  field.drop(216, MIDDLE, 320);
};

test("it sleeps at once untouched, and after a drag every pixel comes home", () => {
  const field = showing(light(CURVE));
  expect(sleep(field)).toBe(0);
  const home = rest(field);

  played(field);
  field.step(330);
  expect(field.out.x.some((x, j) => Math.abs(x - (field.cells[j]?.x ?? 0)) > 2)).toBe(true);
  field.leave();
  const took = sleep(field, 340);
  // The ripple is 0.8 s; it doesn't go on long after.
  expect(took).toBeGreaterThan(40);
  expect(took).toBeLessThan(180);
  expect(rest(field)).toEqual(home);
  expect(field.heat.every((h) => h === 0)).toBe(true);

  // Every pixel is on the grid, but for the line's own, which are on the line.
  const ps = points(CURVE);
  let own = 0;
  field.cells.forEach((c, j) => {
    expect(field.out.x[j]).toBe(c.x);
    if (field.out.w[j] === 0) {
      expect(field.out.y[j]).toBe(c.y);
      return;
    }
    own++;
    const [, y] = placeOf(COLS, false, [c.across, curveAt(ps, c.across)]);
    expect(field.out.y[j]).toBeCloseTo(y, 4);
  });
  expect(own).toBe(COLS);
});

test("a ripple runs for another curve, and a drop without a point held does nothing", () => {
  const field = showing(light());
  field.drop(216, MIDDLE, 0);
  expect(sleep(field)).toBe(0);
  field.ripple(216, MIDDLE, 100);
  expect(sleep(field, 100)).toBeGreaterThan(40);
});

test("it moves by the time that has passed, however long a frame takes", () => {
  /** The ms from a drop to rest, with a frame every `frame` ms. */
  const rests = (frame: number) => {
    const field = showing(light(CURVE));
    played(field);
    field.leave();
    let now = 320;
    do now += frame;
    while (field.step(now) && now < 60_000);
    return now - 320;
  };
  const usual = rests(1000 / 60);
  // A slow machine's five frames a second, and a fast screen's.
  for (const frame of [200, 1000 / 72, 1000 / 120])
    expect(Math.abs(rests(frame) - usual)).toBeLessThan(250);
});

test("a held pointer that stays where it is lets it sleep, its pixels pushed aside", () => {
  const field = showing(light());
  const j = 10 * COLS + 50;
  const { x, y } = field.cells[j] as Field["cells"][number];
  field.over(x - 4, y);
  expect(sleep(field)).toBeGreaterThan(5);
  expect(field.out.x[j]).toBeGreaterThan(x + 4);
});

test("with reduced motion it only lights: no pixel leaves its place", () => {
  const field = showing(light(CURVE));
  field.step(0, true);
  const home = [[...field.out.x], [...field.out.y]];
  const places = () => [[...field.out.x], [...field.out.y]];
  played(field, true);
  expect(places()).toEqual(home);
  expect(field.heat.some((h) => h > 0)).toBe(true);
  field.ripple(216, MIDDLE, 330);
  field.step(340, true);
  expect(places()).toEqual(home);
  field.leave();
  sleep(field, 360, true);
  expect(places()).toEqual(home);
});

test("the trail is where the pointer is, also outside the field", () => {
  const field = createField(COLS, () => 0);
  field.show(light());
  field.over(PAD - CELL, MIDDLE);
  const at = (x: number, y: number) => field.heat[(y / CELL) * field.gridCols + x / CELL];
  // Two of the canvas's pixels off the nearest pixel's middle.
  expect(at(12, MIDDLE)).toBe(1);
  const c = field.cells[20 * COLS] as Field["cells"][number];
  expect(field.heat[c.i]).toBe(at(c.x, c.y) as number);
  expect(field.heat[c.i]).toBeGreaterThan(0.5);
});

test("a place has the colour that pulling the line there gives", () => {
  const strongest = (k: Shown["k"], up: number, isLight: boolean) => {
    const c = fieldColour(k, 0.5, up, isLight);
    return c.indexOf(Math.max(...c));
  };
  const sum = (c: number[]) => c.reduce((a, b) => a + b);
  for (const isLight of [false, true]) {
    expect(strongest("curveR", 1, isLight)).toBe(0);
    expect(strongest("curveR", -1, isLight)).toBe(2);
    expect(strongest("curveG", 1, isLight)).toBe(1);
    expect(strongest("curveB", 1, isLight)).toBe(2);
    expect(strongest("curveB", -1, isLight)).toBe(0);
    for (const k of ["curve", "hueLuma"] as const) {
      expect(sum(fieldColour(k, 0.5, 1, isLight))).toBeGreaterThan(
        sum(fieldColour(k, 0.5, -1, isLight)),
      );
    }
    // No saturation is grey.
    const grey = fieldColour("hueSat", 0.3, -1, isLight);
    expect(Math.max(...grey) - Math.min(...grey)).toBeLessThan(1);
  }
});
