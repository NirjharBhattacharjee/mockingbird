/**
 * The optional refinement after the closed form (docs/COLOUR_RESEARCH.md
 * §4.5): unbalanced entropic transport (Sinkhorn with KL-relaxed marginals,
 * Chizat et al. 2018) between 128 palette clusters of the moved clip and of
 * the reference, so a colour the reference lacks isn't dragged across colour
 * space, and the sliced Wasserstein distance that decides whether to keep it.
 */
import { r9 } from "./estimate.ts";
import { kmeans, sphere } from "./stats.ts";

const DIRS = sphere(64);
const JND = 0.02;

/** Every `step`th point of `xs` (3 numbers each) and its weight, for at most `most` points. */
function thin(xs: Float64Array, w: Float64Array, most: number): [Float64Array, Float64Array] {
  const n = w.length;
  if (n <= most) return [xs, w];
  const ix = Array.from({ length: most }, (_, k) => Math.floor(((k + 0.5) * n) / most));
  const out = new Float64Array(most * 3);
  ix.forEach((i, k) => {
    out.set(xs.subarray(i * 3, i * 3 + 3), k * 3);
  });
  return [out, Float64Array.from(ix, (i) => w[i] as number)];
}

/**
 * Sliced Wasserstein-2 between two weighted sets of Oklab colours, over 64
 * fixed directions and 256 quantiles, in JNDs (ΔE_OK 0.02). With
 * cluster-balanced weights it's the metrics' `swGrade`.
 */
export function sliced(
  x: Float64Array,
  wx: Float64Array,
  y: Float64Array,
  wy: Float64Array,
): number {
  const [xs, ws] = thin(x, wx, 4096);
  const [ys, vs] = thin(y, wy, 4096);
  let sum = 0;
  for (let d = 0; d < 64; d++) {
    const u = [
      DIRS[d * 3] as number,
      DIRS[d * 3 + 1] as number,
      DIRS[d * 3 + 2] as number,
    ] as const;
    const qa = levels(xs, ws, u);
    const qb = levels(ys, vs, u);
    for (let k = 0; k < LEVELS; k++) sum += ((qa[k] as number) - (qb[k] as number)) ** 2 / LEVELS;
  }
  return Math.sqrt(sum / 64) / JND;
}

const LEVELS = 256;

/** The weighted quantiles at (k + ½)/256 of the points projected on `u`: one sort, one pass. */
function levels(
  a: Float64Array,
  w: Float64Array,
  u: readonly [number, number, number],
): Float64Array {
  const n = w.length;
  const proj = new Float64Array(n);
  for (let i = 0; i < n; i++)
    proj[i] = r9(
      u[0] * (a[i * 3] as number) +
        u[1] * (a[i * 3 + 1] as number) +
        u[2] * (a[i * 3 + 2] as number),
    );
  const order = Uint32Array.from({ length: n }, (_, i) => i).sort(
    (i, j) => (proj[i] as number) - (proj[j] as number) || i - j,
  );
  let total = 0;
  for (let i = 0; i < n; i++) total += w[i] as number;
  const out = new Float64Array(LEVELS);
  let seen = 0;
  let k = 0;
  for (let j = 0; j < n && k < LEVELS; j++) {
    const i = order[j] as number;
    seen += w[i] as number;
    while (k < LEVELS && seen >= ((k + 0.5) / LEVELS) * total) out[k++] = proj[i] as number;
  }
  for (; k < LEVELS; k++) out[k] = n ? (proj[order[n - 1] as number] as number) : 0;
  return out;
}

/** How far a cluster's displacement reaches, in Oklab: about the spacing of 128 clusters. */
const SIGMA = 0.03;

/**
 * How far each moved clip colour should go to sit on the reference's
 * palette, or undefined when that doesn't bring the two closer. `tolerance`
 * is `contentTolerance`: higher lets more of each palette go unmatched.
 */
export function refine(
  moved: Float64Array,
  wm: Float64Array,
  ref: Float64Array,
  wr: Float64Array,
  tolerance: number,
): Float64Array | undefined {
  const [xs, xw] = thin(moved, wm, 4000);
  const [ys, yw] = thin(ref, wr, 4000);
  const src = kmeans(xs, 3, 128, { weights: xw, seed: 1 });
  const dst = kmeans(ys, 3, 128, { weights: yw, seed: 1 });
  const [n, m] = [src.shares.length, dst.shares.length];
  const C = new Float64Array(n * m);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      let d = 0;
      for (let c = 0; c < 3; c++)
        d += ((src.centres[i * 3 + c] as number) - (dst.centres[j * 3 + c] as number)) ** 2;
      C[i * m + j] = d;
    }
  const eps = 2.5e-5;
  const rho = 2e-3 * (1 - tolerance) + 1e-4;
  const fac = rho / (rho + eps);
  const la = Float64Array.from(src.shares, (v) => Math.log(v || 1e-300));
  const lb = Float64Array.from(dst.shares, (v) => Math.log(v || 1e-300));
  const f = new Float64Array(n);
  const g = new Float64Array(m);
  const row = new Float64Array(Math.max(n, m));
  // Log-domain updates: f = −(ρ/(ρ+ε))·ε·log Σ_j b_j exp((g_j − C_ij)/ε), and g likewise.
  const update = (
    out: Float64Array,
    other: Float64Array,
    lw: Float64Array,
    len: number,
    cost: (i: number, j: number) => number,
  ) => {
    for (let i = 0; i < out.length; i++) {
      let top = Number.NEGATIVE_INFINITY;
      for (let j = 0; j < len; j++) {
        const v = (lw[j] as number) + ((other[j] as number) - cost(i, j)) / eps;
        row[j] = v;
        if (v > top) top = v;
      }
      let s = 0;
      for (let j = 0; j < len; j++) s += Math.exp((row[j] as number) - top);
      out[i] = -fac * eps * (top + Math.log(s));
    }
  };
  for (let it = 0; it < 300; it++) {
    update(f, g, lb, m, (i, j) => C[i * m + j] as number);
    update(g, f, la, n, (j, i) => C[i * m + j] as number);
  }
  const D = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    let mass = 0;
    const bar = [0, 0, 0];
    for (let j = 0; j < m; j++) {
      const p = Math.exp(
        (la[i] as number) +
          (lb[j] as number) +
          ((f[i] as number) + (g[j] as number) - (C[i * m + j] as number)) / eps,
      );
      mass += p;
      for (let c = 0; c < 3; c++)
        bar[c] = (bar[c] as number) + p * (dst.centres[j * 3 + c] as number);
    }
    const share = src.shares[i] as number;
    if (!(mass > 0) || !share) continue;
    const keep = Math.min(1, mass / share);
    for (let c = 0; c < 3; c++)
      D[i * 3 + c] = keep * ((bar[c] as number) / mass - (src.centres[i * 3 + c] as number));
  }
  // Smoothed over each cluster's six nearest: neighbours in colour move alike.
  const smooth = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const near = Array.from({ length: n }, (_, j) => j)
      .filter((j) => j !== i)
      .map((j) => {
        let d = 0;
        for (let c = 0; c < 3; c++)
          d += ((src.centres[i * 3 + c] as number) - (src.centres[j * 3 + c] as number)) ** 2;
        return [j, d] as const;
      })
      .sort((a, b) => a[1] - b[1] || a[0] - b[0])
      .slice(0, 6);
    for (let c = 0; c < 3; c++) {
      const around = near.reduce((a, [j]) => a + (D[j * 3 + c] as number), 0) / (near.length || 1);
      smooth[i * 3 + c] = r9(0.5 * (D[i * 3 + c] as number) + 0.5 * around);
    }
  }
  // Each colour moves by its clusters' displacements, weighted by nearness:
  // the nearest cluster alone jumps at the borders and folds the LUT there.
  const out = new Float64Array(moved.length);
  for (let i = 0; i < wm.length; i++) {
    let [total, d0, d1, d2] = [0, 0, 0, 0];
    for (let j = 0; j < n; j++) {
      let d = 0;
      for (let c = 0; c < 3; c++)
        d += ((moved[i * 3 + c] as number) - (src.centres[j * 3 + c] as number)) ** 2;
      const k = Math.exp(-d / (2 * SIGMA * SIGMA));
      total += k;
      d0 += k * (smooth[j * 3] as number);
      d1 += k * (smooth[j * 3 + 1] as number);
      d2 += k * (smooth[j * 3 + 2] as number);
    }
    const t = total || 1;
    out[i * 3] = (moved[i * 3] as number) + d0 / t;
    out[i * 3 + 1] = (moved[i * 3 + 1] as number) + d1 / t;
    out[i * 3 + 2] = (moved[i * 3 + 2] as number) + d2 / t;
  }
  return sliced(out, wm, ref, wr) < sliced(moved, wm, ref, wr) ? out : undefined;
}
