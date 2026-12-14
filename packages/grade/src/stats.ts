/**
 * Small, seeded statistics the match and the metrics share
 * (docs/COLOUR_PLAN.md, foundation): a PRNG, quantiles, robust spread,
 * weighted k-means and fixed directions on the sphere. The same input gives
 * the same output on every run, so a match's LUT hashes the same.
 */

/** mulberry32: a seeded PRNG giving numbers from 0 to 1. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Values = ArrayLike<number>;

/**
 * The `ps` quantiles (0 to 1) of `values`, linearly interpolated; with
 * `weights`, each value counts that much. NaN for no values or no weight.
 */
export function quantiles(values: Values, ps: number[], weights?: Values): number[] {
  const n = values.length;
  if (!weights) {
    const v = Float64Array.from(values).sort();
    return ps.map((p) => {
      if (!n) return Number.NaN;
      const at = Math.min(n - 1, Math.max(0, p * (n - 1)));
      const lo = Math.floor(at);
      const hi = Math.min(n - 1, lo + 1);
      return (v[lo] as number) + (at - lo) * ((v[hi] as number) - (v[lo] as number));
    });
  }
  const order = Uint32Array.from({ length: n }, (_, i) => i).sort(
    (i, j) => (values[i] as number) - (values[j] as number),
  );
  let total = 0;
  for (let i = 0; i < n; i++) total += weights[i] as number;
  return ps.map((p) => {
    if (!(total > 0)) return Number.NaN;
    const want = p * total;
    let seen = 0;
    for (const i of order) {
      seen += weights[i] as number;
      if (seen >= want) return values[i] as number;
    }
    return values[order[n - 1] as number] as number;
  });
}

export const median = (values: Values, weights?: Values) =>
  quantiles(values, [0.5], weights)[0] as number;

/** Median absolute deviation, scaled by 1.4826 to read as a standard deviation for normal data. */
export function mad(values: Values, weights?: Values): number {
  const m = median(values, weights);
  return (
    1.4826 *
    median(
      Float64Array.from(values, (v) => Math.abs(v - m)),
      weights,
    )
  );
}

export type Clusters = {
  /** k centres, `dim` numbers each. */
  centres: Float64Array;
  /** Each centre's share of the total weight, adding to 1. */
  shares: number[];
  /** Each point's centre. */
  labels: Uint16Array;
};

/**
 * Weighted k-means (k-means++ seeding from `seed`, then Lloyd's steps) on
 * `points`, `dim` numbers each. Fewer distinct points than `k` gives fewer
 * centres. ponytail: O(n·k) a step; bin the points first past about 10⁶.
 */
export function kmeans(
  points: Values,
  dim: number,
  k: number,
  { weights, seed = 1, steps = 20 }: { weights?: Values; seed?: number; steps?: number } = {},
): Clusters {
  const n = Math.floor(points.length / dim);
  const w = (i: number) => (weights ? (weights[i] as number) : 1);
  const rand = random(seed);
  const dist = (i: number, c: Float64Array, j: number) => {
    let d = 0;
    for (let x = 0; x < dim; x++)
      d += ((points[i * dim + x] as number) - (c[j * dim + x] as number)) ** 2;
    return d;
  };
  const picked: number[] = [];
  const near = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const centres = new Float64Array(k * dim);
  for (let j = 0; j < k && n; j++) {
    let total = 0;
    for (let i = 0; i < n; i++) total += j ? (near[i] as number) * w(i) : w(i);
    if (!(total > 0)) break;
    let want = rand() * total;
    let pick = n - 1;
    for (let i = 0; i < n; i++) {
      want -= j ? (near[i] as number) * w(i) : w(i);
      if (want <= 0) {
        pick = i;
        break;
      }
    }
    for (let x = 0; x < dim; x++) centres[j * dim + x] = points[pick * dim + x] as number;
    picked.push(pick);
    for (let i = 0; i < n; i++) near[i] = Math.min(near[i] as number, dist(i, centres, j));
  }
  const m = picked.length;
  const labels = new Uint16Array(n);
  const mass = new Float64Array(m);
  for (let step = 0; step < steps; step++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Number.POSITIVE_INFINITY;
      for (let j = 0; j < m; j++) {
        const d = dist(i, centres, j);
        if (d < bestD) [best, bestD] = [j, d];
      }
      if (labels[i] !== best || step === 0) moved = true;
      labels[i] = best;
    }
    if (!moved) break;
    const sums = new Float64Array(m * dim);
    mass.fill(0);
    for (let i = 0; i < n; i++) {
      const j = labels[i] as number;
      mass[j] = (mass[j] as number) + w(i);
      for (let x = 0; x < dim; x++)
        sums[j * dim + x] = (sums[j * dim + x] as number) + w(i) * (points[i * dim + x] as number);
    }
    for (let j = 0; j < m; j++) {
      const mj = mass[j] as number;
      if (mj)
        for (let x = 0; x < dim; x++) centres[j * dim + x] = (sums[j * dim + x] as number) / mj;
    }
  }
  const total = mass.reduce((a, b) => a + b, 0) || 1;
  return { centres: centres.slice(0, m * dim), shares: [...mass].map((x) => x / total), labels };
}

/** `n` directions spread evenly over the sphere (a Fibonacci lattice), x, y, z each: fixed, so no seed. */
export function sphere(n: number): Float64Array {
  const out = new Float64Array(n * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const z = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - z * z);
    out.set([r * Math.cos(golden * i), r * Math.sin(golden * i), z], i * 3);
  }
  return out;
}
