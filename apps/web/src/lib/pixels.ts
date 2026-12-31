import type { Point } from "./grade";

/**
 * What the honeycomb (`hive.ts`) and the curves (`curve-field.ts`) share: the size of a pixel, its
 * colours, and how a field of them moves. Lengths are the page's pixels at full size, y down.
 */

export type Rgb = [number, number, number];

/** One pixel of the picture and the gap after it. */
export const CELL = 4;

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Red, yellow, green, cyan, blue and magenta, on a dark ground and on a light one. */
export const HUES: Record<"dark" | "light", Rgb[]> = {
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
export const GREY: Rgb = [122, 126, 150];

/** How far out of a hexagon with corners at the top and bottom a place is: 1 on its edge. */
export const reach = (u: number, v: number) =>
  Math.max(Math.abs(u) / (Math.sqrt(3) / 2), Math.abs(u) / Math.sqrt(3) + Math.abs(v));

const NONE: Point = [0, 0];
/** How far a pixel at (x, y) is pushed from a place it shies from, by those less than `r` away. */
export function shy(x: number, y: number, [px, py]: Point, r: number, by: number): Point {
  const d = Math.hypot(x - px, y - py);
  if (d >= r || d <= 0.01) return NONE;
  return [((x - px) / d) * (r - d) * by, ((y - py) / d) * (r - d) * by];
}

const clamp = (n: number, by: number) => Math.min(by, Math.max(-by, n));
/** One step of the movement, in ms. */
const STEP = 1000 / 60;
/** The most steps one frame makes up for: under four frames a second, it moves slower. */
const MOST = 15;

/**
 * How a grid of pixels moves: a wave that runs through it, a trail of heat behind the pointer,
 * rings that ripple out, and how far each pixel has been pushed from its place. `step` moves it all
 * on by the time since the step before, in sixtieths of a second. A pixel's number is its row
 * times `cols` and its column.
 *
 * `first` is how far in and down the first pixel's middle is. A ring runs for `life` ms, gets
 * `far` out in that time and lights what's less than `thick` from it.
 */
export function createMotion(
  cols: number,
  rows: number,
  random: () => number,
  { first, life, far, thick }: { first: number; life: number; far: number; thick: number },
) {
  let wave = new Float32Array(cols * rows);
  let before = new Float32Array(cols * rows);
  const heat = new Float32Array(cols * rows);
  const dx = new Float32Array(cols * rows);
  const dy = new Float32Array(cols * rows);
  let rings: { x: number; y: number; at: number }[] = [];
  let pointer: Point | undefined;
  let last: Point = [0, 0];
  /** When the last step was, while something moves, and the time not yet moved through. */
  let seen: number | undefined;
  let owed = 0;

  /** The column or row at a length from the left or the top. */
  const cell = (n: number) => Math.floor((n - first) / CELL + 0.5);
  const splash = (x: number, y: number, by: number) => {
    const [c, r] = [cell(x), cell(y)];
    if (c > 1 && r > 1 && c < cols - 2 && r < rows - 2)
      wave[r * cols + c] = (wave[r * cols + c] as number) + by;
  };
  /** Lights the pixels near a point, fewer of them further out. */
  const warm = (x: number, y: number) => {
    const [c, r] = [cell(x), cell(y)];
    for (let j = -3; j <= 3; j++) {
      for (let i = -3; i <= 3; i++) {
        const d = Math.hypot(i, j) / 3;
        if (c + i < 0 || r + j < 0 || c + i >= cols || r + j >= rows) continue;
        if (d > 1 || random() > (1 - d) * 0.7) continue;
        const at = (r + j) * cols + c + i;
        heat[at] = Math.max(heat[at] as number, 0.55 + 0.45 * (1 - d));
      }
    }
  };

  /** Moves the wave, the heat and the rings on by a step, and says if there's any heat or ring left. */
  const flow = (now: number, still: boolean): boolean => {
    rings = still ? [] : rings.filter((r) => now - r.at < life);
    let busy = rings.length > 0;
    if (still) {
      wave.fill(0);
      before.fill(0);
    } else {
      for (let r = 1; r < rows - 1; r++) {
        for (let i = r * cols + 1; i < (r + 1) * cols - 1; i++) {
          const round =
            (wave[i - 1] as number) +
            (wave[i + 1] as number) +
            (wave[i - cols] as number) +
            (wave[i + cols] as number);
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
    return busy;
  };

  return {
    heat,
    /** How far each pixel has been pushed, sideways and down. */
    dx,
    dy,
    splash,
    pointer: () => pointer,
    /** The pointer is at (x, y): it leaves a trail. */
    over(x: number, y: number) {
      if (Math.hypot(x - last[0], y - last[1]) > CELL * 0.7) {
        warm(x, y);
        splash(x, y, 0.5);
        last = [x, y];
      }
      pointer = [x, y];
    },
    leave() {
      pointer = undefined;
    },
    ring(x: number, y: number, now: number) {
      rings.push({ x, y, at: now });
    },
    /** How much of its time a ring that's at (x, y) has run, the newest one's, 0 to 1. */
    ringAt(x: number, y: number, now: number): number | undefined {
      let least: number | undefined;
      for (const r of rings) {
        const gone = (now - r.at) / life;
        if (Math.abs(reach(x - r.x, r.y - y) - gone * far) < thick)
          least = Math.min(gone, least ?? 1);
      }
      return least;
    },
    /** How high the wave is at pixel `i`, and how far its slope moves one that rides it. */
    lift: (i: number) => wave[i] as number,
    rideX: (i: number) => clamp((wave[i + 1] as number) - (wave[i - 1] as number), 1.5) * CELL,
    rideY: (i: number) =>
      clamp((wave[i + cols] as number) - (wave[i - cols] as number), 1.5) * CELL,
    /** Moves pixel `i` `ease` of the way to being pushed by (ax, ay), and says if it still moves. */
    push(i: number, ax: number, ay: number, ease: number): boolean {
      const [ox, oy] = [dx[i] as number, dy[i] as number];
      dx[i] = ox + (ax - ox) * ease;
      dy[i] = oy + (ay - oy) * ease;
      return Math.abs(ax - ox) + Math.abs(ay - oy) > 0.1 || Math.abs(wave[i] as number) > 0.03;
    },
    /**
     * Moves everything on to `now`, and says whether anything still moves. `settle` moves and
     * lights the pixels for one step, `ease` of the way, and says the same of them. Once nothing
     * moves, it's called with an `ease` of 1, which puts every pixel exactly where it rests.
     */
    step(
      now: number,
      still: boolean,
      settle: (now: number, still: boolean, ease: number) => boolean,
    ): boolean {
      // From rest it's one step. After that, as many as the time since the last one holds, to the
      // nearest, so a frame a little early or late is still one.
      owed += seen === undefined ? STEP : now - seen;
      seen = now;
      let steps = Math.round(owed / STEP);
      owed = steps > MOST ? 0 : owed - steps * STEP;
      steps = Math.min(steps, MOST);
      for (; steps > 0; steps--) {
        const busy = flow(now, still);
        if (settle(now, still, 0.2) || busy) continue;
        // Nothing to see moves any more, so what's left of it goes.
        wave.fill(0);
        before.fill(0);
        settle(now, still, 1);
        seen = undefined;
        owed = 0;
        return false;
      }
      return true;
    },
  };
}
