import { oklabRgb, type Point } from "./grade";

/**
 * The honeycomb of the grading page: seven hexagons made of pixels, four over three. This is its
 * shape, its colours and how its pixels move, with no page and no canvas (`hive-paint.ts` draws
 * it, `components/colour/wheel.tsx` is the control). Lengths are the page's pixels at full size.
 *
 * A place in a hexagon is (u right, v up) from its middle, its corners 1 away. A puck is in the
 * grade's own directions (`puckOf`, `zonePuck`), and `shown` and `asked` go between the two.
 */

export type Rgb = [number, number, number];

/** One pixel of the picture and the gap after it. */
export const CELL = 4;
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

/** How far out of a hexagon a place is: 1 on its edge. */
export const reach = (u: number, v: number) =>
  Math.max(Math.abs(u) / (Math.sqrt(3) / 2), Math.abs(u) / Math.sqrt(3) + Math.abs(v));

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

/** Red, yellow, green, cyan, blue and magenta, from the top round to the left, on a dark ground and on a light one. */
const CORNERS: Record<"dark" | "light", Rgb[]> = {
  dark: [
    [240, 112, 143],
    [243, 207, 122],
    [143, 220, 138],
    [116, 214, 230],
    [122, 156, 248],
    [207, 140, 242],
  ],
  light: [
    [214, 32, 74],
    [205, 140, 12],
    [52, 152, 44],
    [8, 150, 178],
    [36, 94, 238],
    [164, 56, 222],
  ],
};
const GREY: Rgb = [122, 126, 150];

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** The colour hexagon `k` has at (u, v), which is the one dragging its puck there adds. */
export function colourAt(k: number, u: number, v: number, light = false): Rgb {
  let hue: Rgb;
  if (k < 4) {
    const corners = CORNERS[light ? "light" : "dark"];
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

const clamp = (n: number, by: number) => Math.min(by, Math.max(-by, n));
/** How long a ripple runs, in ms, and how many hexagons' sides it covers. */
const RIPPLE = 900;
const FAR = 4;
/** One step of the movement, in ms. */
const STEP = 1000 / 60;
/** The most steps one frame makes up for: under four frames a second, it moves slower. */
const MOST = 15;

/**
 * The honeycomb's pixels as they move. The control says what the pointer does and where the pucks
 * are; `step` moves everything on by the time since the step before, in sixtieths of a second, and
 * says whether anything still is moving. Once nothing is, every pixel is exactly where it rests. With `still` (reduced motion)
 * only light changes, and nothing leaves its place.
 */
export function createHive(random: () => number = Math.random) {
  const n = CELLS.length;
  let wave = new Float32Array(COLS * ROWS);
  let before = new Float32Array(COLS * ROWS);
  const heat = new Float32Array(COLS * ROWS);
  const hot = new Float32Array(7);
  /** How far each pixel has been pushed, sideways and down. */
  const dx = new Float32Array(n);
  const dy = new Float32Array(n);
  let rings: { x: number; y: number; at: number }[] = [];
  let pointer: Point | undefined;
  let last: Point = [0, 0];
  /** Where each pixel is now, how strong its colour is, and how far it is to white. */
  const out = {
    x: new Float32Array(n),
    y: new Float32Array(n),
    a: new Float32Array(n),
    w: new Float32Array(n),
  };
  const pucks: Point[] = CENTRES.map(() => [0, 0]);
  let held = -1;
  /** When the last step was, while something moves, and the time not yet moved through. */
  let seen: number | undefined;
  let owed = 0;

  const place = (k: number, [u, v]: Point = pucks[k] as Point): Point => {
    const [x, y] = CENTRES[k] as Point;
    return [x + u * SIDE, y - v * SIDE];
  };
  const splash = (x: number, y: number, by: number) => {
    const c = Math.floor(x / CELL);
    const r = Math.floor(y / CELL);
    if (c > 1 && r > 1 && c < COLS - 2 && r < ROWS - 2)
      wave[r * COLS + c] = (wave[r * COLS + c] as number) + by;
  };
  /** Lights the pixels near a point, fewer of them further out. */
  const warm = (x: number, y: number) => {
    const c = Math.floor(x / CELL);
    const r = Math.floor(y / CELL);
    for (let j = -3; j <= 3; j++) {
      for (let i = -3; i <= 3; i++) {
        const d = Math.hypot(i, j) / 3;
        if (c + i < 0 || r + j < 0 || c + i >= COLS || r + j >= ROWS) continue;
        if (d > 1 || random() > (1 - d) * 0.7) continue;
        const at = (r + j) * COLS + c + i;
        heat[at] = Math.max(heat[at] as number, 0.55 + 0.45 * (1 - d));
      }
    }
  };

  /** Moves every pixel `ease` of the way to where it's pushed, and lights it. Says if one still moves. */
  const settle = (now: number, still: boolean, ease: number): boolean => {
    let busy = false;
    const push = (held < 0 ? 5 : 3.6) * CELL;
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
      let ax = 0;
      let ay = 0;
      if (still) {
        dx[j] = dy[j] = 0;
      } else {
        const shy = ([px, py]: Point, r: number, by: number) => {
          const d = Math.hypot(x - px, y - py);
          if (d >= r || d <= 0.01) return;
          ax += ((x - px) / d) * (r - d) * by;
          ay += ((y - py) / d) * (r - d) * by;
        };
        if (pointer) shy(pointer, push, 0.5);
        if (k === held) {
          ax += pu * CELL * 1.1 * (1 - m);
          ay -= pv * CELL * 1.1 * (1 - m);
        } else if (set) shy(place(k), CELL * 3.4, 0.42);
        const [ox, oy] = [dx[j] as number, dy[j] as number];
        dx[j] = ox + (ax - ox) * ease;
        dy[j] = oy + (ay - oy) * ease;
        if (Math.abs(ax - ox) + Math.abs(ay - oy) > 0.1) busy = true;
        // It rides the wave: the slope moves it, a crest catches the light.
        const lift = wave[i] as number;
        ax = clamp((wave[i + 1] as number) - (wave[i - 1] as number), 1.5) * CELL;
        ay = clamp((wave[i + COLS] as number) - (wave[i - COLS] as number), 1.5) * CELL;
        if (lift > 0.35) w = Math.max(w, 0.5);
        if (Math.abs(lift) > 0.03) busy = true;
        for (const r of rings) {
          const gone = (now - r.at) / RIPPLE;
          if (Math.abs(reach((x - r.x) / SIDE, (r.y - y) / SIDE) - gone * FAR) < 0.16) {
            w = Math.max(w, 0.75 * (1 - gone));
            a = Math.max(a, 1 - 0.5 * gone);
          }
        }
      }
      const h = heat[i] as number;
      if (h > 0) {
        w = Math.max(w, h * 0.8);
        a = Math.max(a, h);
      }
      out.x[j] = x + (dx[j] as number) + ax * (still ? 0 : 1);
      out.y[j] = y + (dy[j] as number) + ay * (still ? 0 : 1);
      out.a[j] = Math.min(1, a);
      out.w[j] = Math.min(0.9, w);
    }
    return busy;
  };

  /** Moves everything on by a sixtieth of a second, and says if anything still moves. */
  const tick = (now: number, still: boolean): boolean => {
    let busy = false;
    rings = still ? [] : rings.filter((r) => now - r.at < RIPPLE);
    if (rings.length) busy = true;
    if (still) {
      wave.fill(0);
      before.fill(0);
    } else {
      for (let r = 1; r < ROWS - 1; r++) {
        for (let i = r * COLS + 1; i < (r + 1) * COLS - 1; i++) {
          const round =
            (wave[i - 1] as number) +
            (wave[i + 1] as number) +
            (wave[i - COLS] as number) +
            (wave[i + COLS] as number);
          before[i] = (round / 2 - (before[i] as number)) * 0.94;
        }
      }
      [wave, before] = [before, wave];
    }
    for (let i = 0; i < heat.length; i++) {
      const h = (heat[i] as number) * 0.93;
      heat[i] = h < 0.1 ? 0 : h;
      if (h >= 0.1) busy = true;
    }
    const at = held >= 0 ? held : pointer ? hexAt(...pointer) : -1;
    for (let k = 0; k < 7; k++) {
      const off = (k === at ? 1 : 0) - (hot[k] as number);
      hot[k] = (hot[k] as number) + off * 0.16;
      if (Math.abs(off) > 0.01) busy = true;
    }
    if (settle(now, still, 0.2) || busy) return true;
    // Nothing to see moves any more, so what's left of it goes.
    wave.fill(0);
    before.fill(0);
    for (let k = 0; k < 7; k++) hot[k] = k === at ? 1 : 0;
    settle(now, still, 1);
    return false;
  };

  return {
    out,
    heat,
    /** Where each puck shows, in its own hexagon; (0, 0) is neutral. */
    pucks,
    place,
    /** The hexagon being dragged, or -1. */
    held: () => held,
    /** The pointer is at (x, y): the pixels shy from it and it leaves a trail. */
    over(x: number, y: number) {
      if (Math.hypot(x - last[0], y - last[1]) > CELL * 0.7) {
        warm(x, y);
        splash(x, y, 0.5);
        last = [x, y];
      }
      pointer = [x, y];
    },
    leave() {
      if (held < 0) pointer = undefined;
    },
    grab(k: number, x: number, y: number) {
      held = k;
      splash(x, y, 2.4);
    },
    /** Lets go of the puck: a ripple runs out from it through the neighbours. */
    drop(now: number) {
      if (held < 0) return;
      const [x, y] = place(held);
      rings.push({ x, y, at: now });
      held = -1;
    },
    /** Throws hexagon `k`'s pixels out from its middle; they come back by themselves. */
    burst(k: number, now: number) {
      for (let j = 0; j < n; j++) {
        const c = CELLS[j] as Cell;
        if (c.k !== k) continue;
        const r = random();
        const a = Math.atan2(-c.v, c.u) + (r - 0.5) * 1.4;
        const d = SIDE * (0.25 + r * 0.75);
        dx[j] = (dx[j] as number) + Math.cos(a) * d;
        dy[j] = (dy[j] as number) + Math.sin(a) * d;
        heat[c.i] = 1;
      }
      pucks[k] = [0, 0];
      const [x, y] = CENTRES[k] as Point;
      rings.push({ x, y, at: now });
    },
    step(now: number, still = false): boolean {
      // From rest it's one step. After that, as many as the time since the last one holds, to the
      // nearest, so a frame a little early or late is still one.
      owed += seen === undefined ? STEP : now - seen;
      seen = now;
      let steps = Math.round(owed / STEP);
      owed = steps > MOST ? 0 : owed - steps * STEP;
      steps = Math.min(steps, MOST);
      for (; steps > 0; steps--) {
        if (tick(now, still)) continue;
        seen = undefined;
        owed = 0;
        return false;
      }
      return true;
    },
  };
}
export type Hive = ReturnType<typeof createHive>;
