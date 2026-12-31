import type { GradeCurve } from "@mockingbird/wire";
import { curveAt, oklabRgb, type Point, wrapped } from "./grade";
import { CELL, createMotion, GREY, HUES, mix, type Rgb, shy } from "./pixels";

/**
 * A curve of the grading page as a field of pixels: its shape, its colours and how its pixels move,
 * with no page and no canvas (`curve-paint.ts` draws it, `components/colour/curves.tsx` is the
 * control). Lengths are the page's pixels at full size, y down, from the canvas's top left. The
 * canvas is `PAD` wider than the field on every side.
 *
 * A curve is shown by how far it is from no change (`off`, up is more), so one that's untouched is
 * a flat line across the middle. The field has room for half of what `off` can be: past that it
 * shows at the edge.
 */

export const ROWS = 41;
/** What's left round the field for its glow, and for pixels pushed out of it. */
export const PAD = 14;
export const HEIGHT = ROWS * CELL;
const MID = (ROWS - 1) / 2;
/** The middle of the first pixel, from the left and from the top. */
const FIRST = PAD + CELL / 2;
/** The least there is between two points' x. */
const APART = 0.01;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** How many columns fit in `width`: odd, so one is in the middle. The bit added is for a width that's a hair short of whole. */
export function colsIn(width: number): number {
  const n = Math.floor(width / CELL + 1e-6);
  return Math.max(3, n % 2 ? n : n - 1);
}
export const widthOf = (cols: number) => cols * CELL;

/** How far a point is from no change. */
export const offOf = (flat: boolean, [x, y]: Point) => y - (flat ? 0.5 : x);

/** The curve's point at `x` that is `off` from no change, held to what a curve can be. */
export const pointAt = (flat: boolean, x: number, off: number): Point => [
  x,
  clamp((flat ? 0.5 : x) + off, 0, 1),
];

/** Where a point shows on the canvas: the ends are on the middle of the first and last pixel. */
export const placeOf = (cols: number, flat: boolean, p: Point): Point => [
  FIRST + p[0] * (widthOf(cols) - CELL),
  FIRST + (0.5 - clamp(offOf(flat, p), -0.5, 0.5)) * (HEIGHT - CELL),
];

/** What a place on the canvas stands for, held to the field. */
export const readAt = (cols: number, [x, y]: Point) => ({
  x: clamp((x - FIRST) / (widthOf(cols) - CELL), 0, 1),
  off: clamp(0.5 - (y - FIRST) / (HEIGHT - CELL), -0.5, 0.5),
});

/** `ps` with point `i` moved to `x` and `off`, kept between its neighbours; the ends keep their x. */
export function movedTo(
  ps: Point[],
  i: number,
  x: number,
  off: number,
  { flat, wrap }: { flat: boolean; wrap: boolean },
): Point[] {
  const next = ps.map((p) => [...p] as Point);
  const end = ps.length - 1;
  const was = ps[i];
  if (!was) return next;
  let to = was[0];
  if (i > 0 && i < end) {
    const lo = (ps[i - 1] as Point)[0] + APART;
    const hi = (ps[i + 1] as Point)[0] - APART;
    // Typed points can be closer than that: one with no room stays where it is.
    if (lo <= hi) to = clamp(x, lo, hi);
  }
  const p = pointAt(flat, to, off);
  next[i] = p;
  // The ends of a curve that wraps are one place, so they move together.
  if (wrap && (i === 0 || i === end)) {
    for (const n of [0, end]) next[n] = [(ps[n] as Point)[0], p[1]];
  }
  return next;
}

/** OkLCh, its hue in degrees. */
const lch = (L: number, C: number, h: number): Rgb => {
  const a = (h * Math.PI) / 180;
  return oklabRgb(L, C * Math.cos(a), C * Math.sin(a)).map((c) => c * 255) as Rgb;
};
/** What a colour's own curve adds and takes away, as places in `HUES`. */
const PAIRS: Partial<Record<GradeCurve, [number, number]>> = {
  curveR: [0, 3],
  curveG: [2, 5],
  curveB: [4, 1],
};

/** The colour of a place in the field, which is what pulling the line there does. `up` is -1 to 1 from the middle. */
export function fieldColour(k: GradeCurve, x: number, up: number, light: boolean): Rgb {
  const pair = PAIRS[k];
  if (pair) {
    const hue = HUES[light ? "light" : "dark"][pair[up < 0 ? 1 : 0]] as Rgb;
    return mix(GREY, hue, Math.min(1, Math.abs(up) * 1.25) ** 0.7);
  }
  const [L, C] = [light ? 0.6 : 0.76, 0.12];
  switch (k) {
    case "curve": {
      const fade = 1 - 0.3 * Math.abs(up);
      return light
        ? lch(clamp(0.62 + 0.1 * up, 0.2, 0.97), 0.1 * fade, 235)
        : lch(clamp(0.7 + 0.2 * up, 0.2, 0.97), 0.075 * fade, 222 - up * 18);
    }
    case "hueHue":
      return lch(L, C, x * 360 + up * 60);
    case "hueSat":
      return lch(L, C * Math.min(1.35, 0.75 + up * 0.75), x * 360);
    case "hueLuma":
      return lch(L + up * 0.2, C * (1 - 0.25 * Math.abs(up)), x * 360);
    case "lumaSat":
      return lch((light ? 0.42 : 0.5) + x * 0.36, 0.075 + up * 0.075, 300);
    default:
      return lch(L, x * (0.09 + up * 0.09), 300);
  }
}

export type Line = { k: GradeCurve; flat: boolean; wrap: boolean; ps: Point[] };
/** The curve that's edited, and the others that change something. */
export type Shown = Line & { others: Line[] };

/** A line in one column, in rows from the top: where it is, and the rows from `lo` to `hi` it goes through. */
type Run = { top: number; lo: number; hi: number };

/** A line through every column. Where it's steep, a column goes halfway to the next one's, so there's no gap. */
function runs(cols: number, { flat, wrap, ps }: Line): Run[] {
  const all = wrap ? wrapped(ps) : ps;
  const row = (c: number) => {
    const x = clamp(c / (cols - 1), 0, 1);
    return (0.5 - clamp(offOf(flat, [x, curveAt(all, x)]), -0.5, 0.5)) * (ROWS - 1);
  };
  const between = Array.from({ length: cols + 1 }, (_, c) => row(c - 0.5));
  return Array.from({ length: cols }, (_, c) => {
    const top = row(c);
    const [a, b] = [between[c] as number, between[c + 1] as number];
    return { top, lo: Math.min(top - 0.5, a, b), hi: Math.max(top + 0.5, a, b) };
  });
}
/** Whether it goes through more than the one row it's in. */
const steep = ({ top, lo, hi }: Run) => lo < top - 0.5 || hi > top + 0.5;
const on = (run: Run, r: number) =>
  steep(run) ? r >= run.lo && r <= run.hi : r === Math.round(run.top);

export type Dot = {
  /** Its middle, on the canvas. */
  x: number;
  y: number;
  /** How far across the field it is, 0 to 1, and how far up from the middle, -1 to 1. */
  across: number;
  up: number;
  /** Its place in the grid. */
  i: number;
};

/**
 * The pixels of a field `cols` wide as they move. The control says what the pointer does and what
 * the grade's curves are; `step` is as the honeycomb's (`createHive`): it says whether anything
 * still moves, and once nothing does every pixel is exactly where it rests. With `still` (reduced
 * motion) only light changes, and nothing leaves its place.
 */
export function createField(cols: number, random: () => number = Math.random) {
  // The grid has four pixels more on every side, in line with the field's; the outermost are half off the canvas.
  const gridCols = cols + 8;
  const gridRows = ROWS + 8;
  const motion = createMotion(gridCols, gridRows, random, {
    first: 0,
    life: 800,
    far: 260,
    thick: 7,
  });
  const cells: Dot[] = [];
  for (let i = 0; i < gridCols * gridRows; i++) {
    const [gc, gr] = [i % gridCols, Math.floor(i / gridCols)];
    const [c, r] = [gc - 4, gr - 4];
    const [x, y] = [gc * CELL, gr * CELL];
    if (c >= 0 && r >= 0 && c < cols && r < ROWS)
      cells.push({ x, y, across: c / (cols - 1), up: (MID - r) / MID, i });
  }
  const n = cells.length;
  /** Where each pixel is now, how strong its colour is (0 isn't drawn), how far it is to white, and which of the `others` goes through it, from 1. */
  const out = {
    x: Float32Array.from(cells, (c) => c.x),
    y: Float32Array.from(cells, (c) => c.y),
    a: new Float32Array(n),
    w: new Float32Array(n),
    other: new Uint8Array(n),
  };
  /** Each pixel at rest: how far down it is, and its light. */
  const home = {
    y: Float32Array.from(out.y),
    a: new Float32Array(n),
    w: new Float32Array(n),
  };
  let now: Shown | undefined;
  let held = false;

  /** How strong a pixel of the untouched field is: a long hexagon with its tips at the middle row's ends, 0 outside it. */
  const ground = (c: number, r: number) => {
    const far = Math.abs(r - MID) / MID;
    const side = (Math.min(c, cols - 1 - c) / (cols - 1)) * widthOf(cols);
    return side >= (far * HEIGHT) / 2 / Math.sqrt(3) - 1 ? 0.17 + 0.17 * (1 - far) ** 0.8 : 0;
  };

  const show = (s: Shown) => {
    now = s;
    const mine = runs(cols, s);
    const others = s.others.map((o) => runs(cols, o));
    for (let j = 0; j < n; j++) {
      const [c, r] = [j % cols, Math.floor(j / cols)];
      const run = mine[c] as Run;
      const deep = Math.abs(run.top - MID);
      // The line glows, and so does what's between it and the middle.
      const near = Math.max(0, run.lo + 0.5 - r, r - run.hi + 0.5);
      let a = ground(c, r) + 0.36 * Math.exp((-near * near) / 14);
      if (deep > 0.6 && (r - run.top) * (r - MID) <= 0)
        a = Math.max(a, 0.62 + (0.2 * Math.abs(r - MID)) / Math.max(1, deep));
      const line = on(run, r);
      const other = line ? 0 : others.findIndex((o) => on(o[c] as Run, r)) + 1;
      if (other) a = Math.max(a, 0.72);
      home.a[j] = line ? 1 : a < 0.06 ? 0 : a;
      home.w[j] = line ? 0.5 : 0;
      // The line's own pixel sits exactly on it, not on the grid.
      home.y[j] = FIRST + (line && !steep(run) ? run.top : r) * CELL;
      out.other[j] = other;
    }
  };

  /** Moves every pixel `ease` of the way to where it's pushed, and lights it. Says if one still moves. */
  const settle = (at: number, still: boolean, ease: number): boolean => {
    let busy = false;
    const pointer = still ? undefined : motion.pointer();
    for (let j = 0; j < n; j++) {
      const { x, y, i } = cells[j] as Dot;
      let a = home.a[j] as number;
      let w = home.w[j] as number;
      const [ax, ay] = pointer ? shy(x, y, pointer, 4 * CELL, 0.45) : [0, 0];
      if (motion.push(i, ax, ay, still ? 1 : ease) && !still) busy = true;
      if (motion.lift(i) > 0.35) {
        w = Math.max(w, 0.4);
        // Enough to be drawn where the field has no pixel.
        a = Math.max(a, 0.01);
      }
      const gone = motion.ringAt(x, y, at);
      if (gone !== undefined) {
        w = Math.max(w, 0.6 * (1 - gone));
        a = Math.max(a, 1 - 0.5 * gone);
      }
      const h = motion.heat[i] as number;
      if (h > 0) {
        w = Math.max(w, h * 0.5);
        a = Math.max(a, h);
      }
      out.x[j] = x + (motion.dx[i] as number) + motion.rideX(i);
      out.y[j] = (home.y[j] as number) + (motion.dy[i] as number) + motion.rideY(i);
      out.a[j] = a;
      out.w[j] = w;
    }
    return busy;
  };

  return {
    cols,
    /** Every pixel of the field, row by row, in the order of `out`. */
    cells,
    out,
    /** The trail, by a pixel's place in the grid. Pixel `i`'s middle is `CELL` times its column and its row. */
    heat: motion.heat,
    gridCols,
    shown: () => now,
    /** What the grade's curves are now; nothing moves by itself for it. */
    show,
    /** The pointer is at (x, y): the pixels shy from it and it leaves a trail. */
    over: motion.over,
    leave() {
      if (!held) motion.leave();
    },
    grab(x: number, y: number) {
      held = true;
      motion.splash(x, y, 2);
    },
    /** Lets go of the point at (x, y): a ripple runs out from it. */
    drop(x: number, y: number, at: number) {
      if (!held) return;
      held = false;
      motion.ring(x, y, at);
    },
    /** A ripple from (x, y), for when another curve is picked. */
    ripple: motion.ring,
    step: (at: number, still = false): boolean => motion.step(at, still, settle),
  };
}
export type Field = ReturnType<typeof createField>;
