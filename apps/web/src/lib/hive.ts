import { oklabRgb, type Point } from "./grade";
import { CELL, createMotion, GREY, HUES, mix, type Rgb, reach, shy } from "./pixels";

export { CELL, mix, type Rgb, reach };

/**
 * The honeycomb of the grading page: seven hexagons made of pixels, four over three. This is its
 * shape, its colours and how its pixels move, with no page and no canvas (`hive-paint.ts` draws
 * it, `components/colour/wheel.tsx` is the control). Lengths are the page's pixels at full size.
 *
 * A place in a hexagon is (u right, v up) from its middle, its corners 1 away. A puck is in the
 * grade's own directions (`puckOf`, `zonePuck`), and `shown` and `asked` go between the two.
 */

/** Pixels from a hexagon's middle to its side. */
const HALF = 11;
/** From side to side, and from the middle to a corner. */
export const WIDE = 2 * HALF * CELL;
export const SIDE = WIDE / Math.sqrt(3);
/** What's left round the honeycomb for its glow, and for pixels pushed out of it. */
export const PAD = 14;
export const COLS = (4 * WIDE + 2 * PAD) / CELL;
export const ROWS = 52;
export const WIDTH = COLS * CELL;
export const HEIGHT = ROWS * CELL;

/** To the middle of the nearest pixel: every hexagon's centre is on one, so all seven are the same. */
const middle = (n: number) => (Math.round(n / CELL - 0.5) + 0.5) * CELL;
/** Where each hexagon's middle is: Lift, Gamma, Gain, Offset, then Shadows, Midtones, Highlights. */
export const CENTRES: Point[] = Array.from({ length: 7 }, (_, k) => {
  const down = k < 4 ? 0 : Math.round((1.5 * SIDE) / CELL) * CELL;
  return [PAD + WIDE / 2 + WIDE * (k < 4 ? k : k - 3.5), middle(PAD + SIDE) + down];
});

/** Where the pixels end: half of one short of the edge, which leaves the gap between two hexagons. */
export const DRAWN = (WIDE / 2 - CELL / 2) / (WIDE / 2);
/** Where a puck stops, a little inside the pixels, so its cross is always on some. */
export const EDGE = 0.93;

/** Which hexagon a point is in, or -1 in a gap or outside. */
export const hexAt = (x: number, y: number) =>
  CENTRES.findIndex(([a, b]) => reach((x - a) / SIDE, (b - y) / SIDE) <= DRAWN);

/** A place inside the hexagon as it is, one past `most` of the way out brought straight in to there. */
function held([x, y]: Point, most = 1): Point {
  const m = reach(x, y);
  return m > most ? [(x / m) * most, (y / m) * most] : [x, y];
}

const spun = ([x, y]: Point, degrees: number): Point => {
  const a = (degrees * Math.PI) / 180;
  const [c, s] = degrees === 90 || degrees === -90 ? [0, degrees / 90] : [Math.cos(a), Math.sin(a)];
  // Adding 0 makes a -0 a 0.
  return [x * c - y * s + 0, x * s + y * c + 0];
};

/** The hue of sRGB's red in Oklab, in degrees. */
const RED = 29.23;
/** How far hexagon `k` is turned from its puck. The puck of the first four has red at the right; the zones' is Oklab a and b. */
const turnOf = (k: number) => (k < 4 ? 90 : 90 - RED);

/** A puck turned to have red at the top, with one from past the edge left out there. */
export function turned(k: number, puck: Point): Point {
  const [u, v] = spun(puck, turnOf(k));
  return [u * EDGE, v * EDGE];
}

/** Where hexagon `k` shows a puck: red at the top, and one from past the edge at the edge. */
export function shown(k: number, puck: Point): Point {
  const [u, v] = held(spun(puck, turnOf(k)));
  return [u * EDGE, v * EDGE];
}

/** How far out (u, v) is, 1 at the edge a puck stops at. */
export const outAt = ([u, v]: Point) => reach(u / EDGE, v / EDGE);

/**
 * The puck that's asked for by moving hexagon `k`'s to (u, v), held to the hexagon. A grade can
 * have one from past the edge; moved a little from there, it's held to `most` instead.
 */
export const asked = (k: number, [u, v]: Point, most = 1): Point =>
  spun(held([u / EDGE, v / EDGE], most), -turnOf(k));

/** The colour hexagon `k` has at (u, v), which is the one dragging its puck there adds. */
export function colourAt(k: number, u: number, v: number, light = false): Rgb {
  let hue: Rgb;
  if (k < 4) {
    // From the top round to the left.
    const corners = HUES[light ? "light" : "dark"];
    const at = ((Math.atan2(v, u) / Math.PI) * 3 + 4.5) % 6;
    const n = Math.floor(at);
    hue = mix(corners[n] as Rgb, corners[(n + 1) % 6] as Rgb, at - n);
  } else {
    const [a, b] = spun([u, v], -turnOf(k));
    const d = Math.hypot(a, b) || 1;
    // As strong as sRGB has at every hue: any stronger is cut off, which changes the hue.
    const [L, C] = light ? [0.6, 0.12] : [0.76, 0.12];
    hue = oklabRgb(L, (a / d) * C, (b / d) * C).map((c) => c * 255) as Rgb;
  }
  return mix(GREY, hue, Math.min(1, reach(u, v) * 1.12) ** 0.8);
}

export type Cell = {
  /** Its middle, on the page and from its hexagon's. */
  x: number;
  y: number;
  u: number;
  v: number;
  /** Which hexagon it's in, how far out, and its place in the grid. */
  k: number;
  m: number;
  i: number;
};

/** Every pixel of the seven hexagons. */
export const CELLS: Cell[] = [];
/** The grid's pixels that are in none: the gaps and round the outside, where only a trail shows. */
export const GAPS: number[] = [];
for (let i = 0; i < COLS * ROWS; i++) {
  const x = ((i % COLS) + 0.5) * CELL;
  const y = (Math.floor(i / COLS) + 0.5) * CELL;
  const k = hexAt(x, y);
  const [a, b] = CENTRES[k] ?? [0, 0];
  const [u, v] = [(x - a) / SIDE, (b - y) / SIDE];
  if (k < 0) GAPS.push(i);
  else CELLS.push({ x, y, u, v, k, m: reach(u, v), i });
}

/** How long a ripple runs, in ms, and how many hexagons' sides it covers. */
const RIPPLE = 900;
const FAR = 4;

/**
 * The honeycomb's pixels as they move. The control says what the pointer does and where the pucks
 * are; `step` moves everything on by the time since the step before, in sixtieths of a second, and
 * says whether anything still is moving. Once nothing is, every pixel is exactly where it rests. With `still` (reduced motion)
 * only light changes, and nothing leaves its place.
 */
export function createHive(random: () => number = Math.random) {
  const n = CELLS.length;
  const motion = createMotion(COLS, ROWS, random, {
    first: CELL / 2,
    life: RIPPLE,
    far: FAR * SIDE,
    thick: 0.16 * SIDE,
  });
  const hot = new Float32Array(7);
  /** Where each pixel is now, how strong its colour is, and how far it is to white. */
  const out = {
    x: new Float32Array(n),
    y: new Float32Array(n),
    a: new Float32Array(n),
    w: new Float32Array(n),
  };
  const pucks: Point[] = CENTRES.map(() => [0, 0]);
  let held = -1;

  const place = (k: number, [u, v]: Point = pucks[k] as Point): Point => {
    const [x, y] = CENTRES[k] as Point;
    return [x + u * SIDE, y - v * SIDE];
  };

  /** Lights the hexagon that's held or under the pointer. Says if one's light still changes. */
  const glow = (ease: number): boolean => {
    let busy = false;
    const pointer = motion.pointer();
    const at = held >= 0 ? held : pointer ? hexAt(...pointer) : -1;
    for (let k = 0; k < 7; k++) {
      const to = k === at ? 1 : 0;
      const off = to - (hot[k] as number);
      hot[k] = ease === 1 ? to : (hot[k] as number) + off * 0.16;
      if (Math.abs(off) > 0.01) busy = true;
    }
    return busy;
  };

  /** Moves every pixel `ease` of the way to where it's pushed, and lights it. Says if one still moves. */
  const settle = (now: number, still: boolean, ease: number): boolean => {
    let busy = glow(ease);
    const push = (held < 0 ? 5 : 3.6) * CELL;
    const pointer = motion.pointer();
    for (let j = 0; j < n; j++) {
      const { x, y, u, v, k, m, i } = CELLS[j] as Cell;
      const [pu, pv] = pucks[k] as Point;
      const set = pu !== 0 || pv !== 0;
      let a = 0.24 + 0.3 * m + (hot[k] as number) * 0.26;
      let w = 0;
      if (set) {
        // Lit from the middle out to where it's pulled.
        const t = Math.min(1, Math.max(0, (u * pu + v * pv) / (pu * pu + pv * pv)));
        const beam = Math.max(0, 1 - Math.hypot(u - pu * t, v - pv * t) / (0.09 + 0.13 * t));
        const near = Math.exp(-((u - pu) ** 2 + (v - pv) ** 2) / 0.07);
        a += 0.62 * Math.max(beam, near);
        w = near * 0.18 + beam * 0.1;
      }
      if (still) {
        motion.push(i, 0, 0, 1);
      } else {
        let [ax, ay] = pointer ? shy(x, y, pointer, push, 0.5) : [0, 0];
        if (k === held) {
          ax += pu * CELL * 1.1 * (1 - m);
          ay -= pv * CELL * 1.1 * (1 - m);
        } else if (set) {
          const [bx, by] = shy(x, y, place(k), CELL * 3.4, 0.42);
          ax += bx;
          ay += by;
        }
        if (motion.push(i, ax, ay, ease)) busy = true;
        // It rides the wave: the slope moves it, a crest catches the light.
        if (motion.lift(i) > 0.35) w = Math.max(w, 0.5);
        const gone = motion.ringAt(x, y, now);
        if (gone !== undefined) {
          w = Math.max(w, 0.75 * (1 - gone));
          a = Math.max(a, 1 - 0.5 * gone);
        }
      }
      const h = motion.heat[i] as number;
      if (h > 0) {
        w = Math.max(w, h * 0.8);
        a = Math.max(a, h);
      }
      out.x[j] = x + (motion.dx[i] as number) + motion.rideX(i);
      out.y[j] = y + (motion.dy[i] as number) + motion.rideY(i);
      out.a[j] = Math.min(1, a);
      out.w[j] = Math.min(0.9, w);
    }
    return busy;
  };

  return {
    out,
    heat: motion.heat,
    /** Where each puck shows, in its own hexagon; (0, 0) is neutral. */
    pucks,
    place,
    /** The hexagon being dragged, or -1. */
    held: () => held,
    /** The pointer is at (x, y): the pixels shy from it and it leaves a trail. */
    over: motion.over,
    leave() {
      if (held < 0) motion.leave();
    },
    grab(k: number, x: number, y: number) {
      held = k;
      motion.splash(x, y, 2.4);
    },
    /** Lets go of the puck: a ripple runs out from it through the neighbours. */
    drop(now: number) {
      if (held < 0) return;
      motion.ring(...place(held), now);
      held = -1;
    },
    /** Throws hexagon `k`'s pixels out from its middle; they come back by themselves. */
    burst(k: number, now: number) {
      const { dx, dy, heat } = motion;
      for (const c of CELLS) {
        if (c.k !== k) continue;
        const r = random();
        const a = Math.atan2(-c.v, c.u) + (r - 0.5) * 1.4;
        const d = SIDE * (0.25 + r * 0.75);
        dx[c.i] = (dx[c.i] as number) + Math.cos(a) * d;
        dy[c.i] = (dy[c.i] as number) + Math.sin(a) * d;
        heat[c.i] = 1;
      }
      pucks[k] = [0, 0];
      motion.ring(...(CENTRES[k] as Point), now);
    },
    step: (now: number, still = false): boolean => motion.step(now, still, settle),
  };
}
export type Hive = ReturnType<typeof createHive>;
