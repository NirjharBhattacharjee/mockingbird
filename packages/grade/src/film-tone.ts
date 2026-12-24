/**
 * The film grade's tone (docs/COLOUR_FILM.md): where a picture's tones go,
 * and the one smooth curve that takes them there. The curve is an S of four
 * numbers, not a line through seven points: it runs on each channel, so a
 * dent in it turns a red chair green.
 */
import type { Tones } from "./film-read.ts";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export type ToneMood = {
  /** Times the blacks, the midtones and the highlights. */
  black: number;
  mid: number;
  top: number;
  /** Times the light a dim picture's shade and middle are given. */
  dim: number;
  /** Times the light a face is given. */
  face: number;
};

/** Where the picture's luma percentiles go, and its skin. */
export type ToneAims = { q: number[]; skin?: number };

/**
 * How many times brighter an underexposed picture has to be, by its 99th
 * percentile: something in a finished shot is bright, a lamp or a window at
 * night, and here nothing is.
 */
export const lift = (q99: number) => clamp(0.88 / Math.max(0.05, q99), 1, 2) ** 0.85;

/** The most the curve turns one step of tone into: more, and flat footage bands and shows its noise. */
const STEEP = 2;
/**
 * What each percentile weighs in the curve. Misses count against their size,
 * so five dark tones outvote one highlight, which is what says how bright a
 * picture is.
 */
export const WEIGH = [1, 1, 1, 1, 1, 10, 1];

/**
 * Where a picture's tones go. Finished films against camera footage say the
 * blacks go deeper and the midtones nearly hold; blind rankings
 * (docs/COLOUR_BENCH.md) say how far, and that the light tones of a dim
 * picture want lifting. Night, a black backdrop and a white room stay what
 * they are.
 *
 * `grey`, 0 to 1, is how grey a curve with these aims left the blacks
 * (`greyed`). A dim picture under a veil, of haze, water or sun on the lens,
 * can't have its middle brought up and its blacks put down: the blacks go
 * first, as a colourist sets them, or it's milk.
 */
export function toneAims(r: Tones, m: ToneMood, grey = 0): ToneAims {
  const more = lift(r.q[6] as number);
  const up = (v: number) => Math.min(1, v * more);
  const clear = 1 - grey * clamp((0.45 - (r.q[3] as number)) / 0.1, 0, 1);
  const [q1, q5, q25, q50, q75, q95, q99] = r.q as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  // A picture with nothing dark in it, a sky or a white wall, has no blacks to bring down, and one with contrast enough keeps what's in its shade.
  const dark = clamp((0.6 - q1) / 0.35, 0, 1);
  const deep = m.black + (1 - m.black) * clamp((q95 - q5 - 0.7) / 0.2, 0, 1);
  const black = (aim: number, was: number) => was + dark * (Math.min(deep * aim, was) - was);
  // `mid` is for the tones where cameras leave them, and a bright one's stay.
  const mid = (x: number) => {
    const v = Math.min(1, x * (1 + clear * (more - 1)));
    return v * (m.mid + (1 - m.mid) * clamp((v - 0.55) / 0.35, 0, 1));
  };
  // `most` more light for a tone at `full` or under, and none by `none`. The S has the blacks and
  // the whites to reach too and gives about a quarter of it: a dark picture's shade ends up where it was.
  const lit = (v: number, most: number, full: number, none: number) =>
    v * (1 + clear * m.dim * most * clamp((none - v) / (none - full), 0, 1));
  const high = Math.min(Math.max(0.5 * up(q95) + 0.47, Math.min(up(q95), 0.95)), 1.4 * q95, 0.94);
  const top = Math.min(Math.max(0.6 * up(q99) + 0.36, high + 0.02), 1.35 * q99, 0.975);
  const q = [
    black(0.009 + 0.3 * q1, q1),
    black(0.015 + 0.375 * q5, q5),
    lit(mid(q25), 0.5, 0.12, 0.2) * (1 - 0.07 * dark),
    lit(mid(q50), 0.45, 0.25, 0.5),
    Math.min(lit(mid(q75), 0.35, 0.25, 0.5) * 1.02, 0.97 * high),
    high * m.top,
    top * m.top,
  ];
  // From the middle out, no further apart than the curve may take them.
  const reach = (i: number, from: number) =>
    (q[from] as number) + STEEP * ((r.q[i] as number) - (r.q[from] as number));
  for (const i of [2, 1, 0]) q[i] = Math.max(q[i] as number, reach(i, i + 1));
  for (const i of [4, 5, 6]) q[i] = Math.min(q[i] as number, reach(i, i - 1));
  // A picture with contrast enough already goes only part of the way: the whole of it burns the sky and shuts the shade.
  const some = clamp(1 - 1.5 * (q95 - q5 - 0.6), 0.7, 1);
  for (const [i, was] of r.q.entries()) q[i] = was + some * ((q[i] as number) - was);
  if (!r.skin) return { q };
  // Contrast is never paid for by a face, and what's near it in tone goes with it, less the further off it is.
  const skin = skinAim(r.skin.luma, r.skin.face) * m.face;
  const off = skin - between(r.q, q, r.skin.luma);
  const near = (x: number) => Math.max(0, 1 - Math.abs(Math.log2(x / (r.skin?.luma ?? x))) / 1.4);
  return { q: q.map((v, i) => v + off * near(Math.max(0.005, r.q[i] as number))), skin };
}

/** How grey blacks at luma `q1` are, 0 to 1: black up to 0.03, and all veil by 0.13. */
export const greyed = (q1: number) => clamp((q1 - 0.03) / 0.1, 0, 1);

/** The line through `ys` at `xs`, read at `x`. */
function between(xs: number[], ys: number[], x: number): number {
  const at = xs.findIndex((v) => v >= x);
  // Past them all, as a small lit face in the dark is, it's the last two's line.
  const i = at < 0 ? xs.length - 1 : Math.max(1, at);
  const [x0, x1, y0, y1] = [xs[i - 1], xs[i], ys[i - 1], ys[i]] as [number, number, number, number];
  return y0 + (y1 - y0) * clamp((x - x0) / Math.max(1e-6, x1 - x0), 0, 1);
}

/** The most light a face is given, luma: one brighter than this is burnt. */
export const LIT = 0.66;

/**
 * A burnt face gives some light back. One big enough to be what the shot is
 * about gets more, by up to two thirds of a stop and less as it nears `LIT`:
 * it's what blind judges asked for most, of dark faces and light ones alike.
 * One in deep shade needs more than that, and no pixel tells it from dark
 * skin in good light, so whoever can see the picture says (`relight`).
 */
function skinAim(y: number, size: number): number {
  if (y > LIT) return LIT + 0.5 * (y - LIT);
  const about = clamp((size - 0.05) / 0.15, 0, 1);
  return Math.min(y * (1 + 0.2 * about), y + 0.6 * about * (LIT - y));
}

/** The curve's black point, white point, contrast and lean (above 0 is brighter). */
type S = [number, number, number, number];
/** The whitest the curve makes anything: paper, not a hole in the screen. */
const PAPER = 0.985;

/** Where the curve `s` puts `x`. */
export function toneAt(x: number, [black, white, contrast, lean]: S): number {
  const u = clamp((x - black) / (white - black), 0, 1);
  return u <= 0 ? 0 : u >= 1 ? PAPER : PAPER / (1 + Math.exp(-lean) * ((1 - u) / u) ** contrast);
}

/** The most the curve `s` makes of one step of tone. */
function steepest(s: S): number {
  const [black, white] = s;
  let most = 0;
  for (const u of [0.01, 0.05, 0.12, 0.25, 0.42, 0.6, 0.78, 0.9]) {
    const x = black + u * (white - black);
    most = Math.max(most, (toneAt(x + 0.01, s) - toneAt(x, s)) / 0.01);
  }
  return most;
}

/** A tone, where it should go and how much that counts. A `black` one is never to go up: night isn't milk. */
type Pair = { from: number; to: number; weight: number; black?: boolean };
/** What a black that goes up costs, times a miss of the same size. */
const UP = 3;

/**
 * A curve taking each of `from` to its `to`, each with a weight, as nearly as
 * one S can. Its white point is never far under `peak`, or a lamp in a dim
 * room comes out a white hole and a field of yellow flowers one flat orange.
 */
export function toneCurve(pairs: Pair[], peak = 0): S {
  const off = (s: S) =>
    pairs.reduce(
      (e, p) => {
        const at = toneAt(p.from, s);
        const up = p.black ? Math.max(0, at - p.from) : 0;
        return (
          e + p.weight * (((at - p.to) / (p.to + 0.06)) ** 2 + UP * (up / (p.from + 0.06)) ** 2)
        );
      },
      // Pulled toward a gentle S, so three tones close together don't bend it out of shape.
      0.01 * (((s[2] - 1.2) / 0.3) ** 2 + (s[3] / 0.6) ** 2 + (s[0] / 0.1) ** 2) +
        0.01 * ((1 - s[1]) / 0.2) ** 2 +
        0.3 * Math.max(0, steepest(s) - STEEP) ** 2,
    );
  const [LOW, HIGH]: [S, S] = [
    [0, clamp(peak - 0.1, 0.55, 1), 0.9, -1.2],
    [0.3, 1, 1.75, 1.2],
  ];
  let best: S = [0, 1, 1.2, 0];
  let least = off(best);
  // A pattern search: each number tried a step either way, the steps halved when none helps.
  for (let step: S = [0.05, 0.08, 0.2, 0.3], k = 0; k < 60; k++) {
    let moved = false;
    for (const i of [0, 1, 2, 3])
      for (const sign of [1, -1]) {
        const s = [...best] as S;
        s[i] = clamp(
          (s[i] as number) + sign * (step[i] as number),
          LOW[i] as number,
          HIGH[i] as number,
        );
        const e = off(s);
        if (e < least) [best, least, moved] = [s, e, true];
      }
    if (!moved) step = step.map((v) => v / 2) as S;
  }
  return best;
}

/** `s` as a grade's `curve`. */
export function curveText(s: S): string {
  const [black, white] = s;
  const xs = [0.04, 0.12, 0.25, 0.42, 0.6, 0.78, 0.9].map((u) => black + u * (white - black));
  const pts = [0, ...(black > 0.003 ? [black] : []), ...xs, ...(white < 0.997 ? [white] : []), 1];
  return pts.map((x) => `${Number(x.toFixed(4))}/${Number(toneAt(x, s).toFixed(4))}`).join(" ");
}
