/**
 * Distances between two clouds of colours (docs/COLOUR_RESEARCH.md §8):
 * sliced Wasserstein-2 over fixed directions, and W1 and Kolmogorov-Smirnov
 * between two sets of numbers. Plain maths on arrays, no randomness.
 */
import { sphere } from "./stats.ts";

/** How many quantiles each projection is compared at. */
export const LEVELS = 256;

type Values = ArrayLike<number>;

/** The `LEVELS` mid-point quantiles ((i + ½) / LEVELS) of `values`, as the step function of the CDF. */
export function levels(values: Values): Float64Array {
  const n = values.length;
  const out = new Float64Array(LEVELS);
  if (!n) return out.fill(Number.NaN);
  const v = Float64Array.from(values).sort();
  for (let i = 0; i < LEVELS; i++)
    out[i] = v[Math.min(n - 1, Math.floor(((i + 0.5) / LEVELS) * n))] as number;
  return out;
}

/** `points` (`dim` numbers each) projected onto `dir`. */
function project(points: Values, dim: number, dir: ArrayLike<number>): Float64Array {
  const n = Math.floor(points.length / dim);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let x = 0; x < dim; x++) s += (points[i * dim + x] as number) * (dir[x] as number);
    out[i] = s;
  }
  return out;
}

/** W2 between two sets of quantile levels. */
const w2 = (a: Float64Array, b: Float64Array) => {
  let s = 0;
  for (let i = 0; i < LEVELS; i++) s += ((a[i] as number) - (b[i] as number)) ** 2;
  return s / LEVELS;
};

/** 64 fixed directions in 3D (`sphere`), or 64 over half the circle in 2D. */
const DIRECTIONS = 64;
function directions(dim: 2 | 3): Float64Array[] {
  if (dim === 3) {
    const s = sphere(DIRECTIONS);
    return Array.from({ length: DIRECTIONS }, (_, i) => s.subarray(i * 3, i * 3 + 3));
  }
  return Array.from({ length: DIRECTIONS }, (_, i) => {
    const t = (Math.PI * i) / DIRECTIONS;
    return Float64Array.of(Math.cos(t), Math.sin(t));
  });
}

/**
 * Sliced Wasserstein-2 between `a` and `b`, points of `dim` (2 or 3)
 * numbers, over 64 fixed directions and `LEVELS` quantiles each, in the
 * points' own units. Scaled by √dim: a projection keeps 1/dim of a shift's
 * square on average, so this way a whole cloud moved by d reads d.
 */
export function slicedW2(a: Values, b: Values, dim: 2 | 3): number {
  let s = 0;
  const dirs = directions(dim);
  for (const d of dirs) s += w2(levels(project(a, dim, d)), levels(project(b, dim, d)));
  return Math.sqrt((dim * s) / dirs.length);
}

/** W2 between two sets of numbers, over `LEVELS` quantiles. */
export const w2of = (a: Values, b: Values) => Math.sqrt(w2(levels(a), levels(b)));

/** W1 between two sets of numbers; `aligned` subtracts each one's median first (the curve's shape). */
export function w1(a: Values, b: Values, aligned = false): number {
  const [qa, qb] = [levels(a), levels(b)];
  const shift = aligned
    ? ((qb[LEVELS / 2] as number) + (qb[LEVELS / 2 - 1] as number)) / 2 -
      ((qa[LEVELS / 2] as number) + (qa[LEVELS / 2 - 1] as number)) / 2
    : 0;
  let s = 0;
  for (let i = 0; i < LEVELS; i++) s += Math.abs((qa[i] as number) + shift - (qb[i] as number));
  return s / LEVELS;
}

/** Kolmogorov-Smirnov: the largest gap between the two empirical CDFs, 0 to 1. */
export function ks(a: Values, b: Values): number {
  const [x, y] = [Float64Array.from(a).sort(), Float64Array.from(b).sort()];
  let [i, j, gap] = [0, 0, 0];
  while (i < x.length && j < y.length) {
    const v = Math.min(x[i] as number, y[j] as number);
    while (i < x.length && (x[i] as number) <= v) i++;
    while (j < y.length && (y[j] as number) <= v) j++;
    gap = Math.max(gap, Math.abs(i / x.length - j / y.length));
  }
  return gap;
}
