/**
 * Lattice regression (Garcia and Gupta 2009): the 3D LUT whose trilinear
 * interpolation best fits moved colours, smooth by a 6-neighbour Laplacian
 * and pulled toward a prior map where there are no colours. The matrix is
 * never formed: conjugate gradient with a Jacobi preconditioner, on a 17³
 * lattice first, then 33³ from there. And the checks a fitted LUT must pass.
 */
import type { Lut } from "./bake.ts";
import { deltaE2000, displayToLab } from "./colour.ts";
import { r9 } from "./estimate.ts";
import type { V3 } from "./inputs.ts";
import type { MatchResult } from "./types.ts";

export type Checks = MatchResult["checks"];

/** Samples binned into 64³ cells of the input: mean input, mean target, total weight. */
function bin(xs: Float64Array, ys: Float64Array, w: Float64Array) {
  const cells = new Map<number, number[]>();
  for (let i = 0; i < w.length; i++) {
    const wi = w[i] as number;
    if (!(wi > 0)) continue;
    let key = 0;
    for (let c = 0; c < 3; c++)
      key = key * 64 + Math.min(63, Math.max(0, Math.floor((xs[i * 3 + c] as number) * 64)));
    const s = cells.get(key) ?? [0, 0, 0, 0, 0, 0, 0];
    for (let c = 0; c < 3; c++) {
      s[c] = (s[c] as number) + wi * (xs[i * 3 + c] as number);
      s[3 + c] = (s[3 + c] as number) + wi * (ys[i * 3 + c] as number);
    }
    s[6] = (s[6] as number) + wi;
    cells.set(key, s);
  }
  const keys = [...cells.keys()].sort((a, b) => a - b);
  const x = new Float64Array(keys.length * 3);
  const y = new Float64Array(keys.length * 3);
  const wt = new Float64Array(keys.length);
  keys.forEach((k, i) => {
    const s = cells.get(k) as number[];
    const m = s[6] as number;
    for (let c = 0; c < 3; c++) {
      x[i * 3 + c] = (s[c] as number) / m;
      y[i * 3 + c] = (s[3 + c] as number) / m;
    }
    wt[i] = m;
  });
  return { x, y, w: wt };
}

/** The eight lattice points round each sample and their trilinear weights. */
function corners(x: Float64Array, size: number) {
  const n = x.length / 3;
  const idx = new Int32Array(n * 8);
  const wt = new Float64Array(n * 8);
  const top = size - 1;
  for (let i = 0; i < n; i++) {
    const at = [0, 1, 2].map((c) => Math.min(top, Math.max(0, (x[i * 3 + c] as number) * top)));
    const lo = at.map((v) => Math.min(top - 1, Math.floor(v)));
    const t = at.map((v, c) => v - (lo[c] as number));
    for (let k = 0; k < 8; k++) {
      const d = [k & 1, (k >> 1) & 1, (k >> 2) & 1] as const;
      let wk = 1;
      for (let c = 0; c < 3; c++) wk *= d[c] ? (t[c] as number) : 1 - (t[c] as number);
      idx[i * 8 + k] =
        (((lo[2] as number) + d[2]) * size + (lo[1] as number) + d[1]) * size +
        (lo[0] as number) +
        d[0];
      wt[i * 8 + k] = wk;
    }
  }
  return { idx, wt };
}

/** `lut` at `c`, trilinear; plain loops, for the many samples a match reads. */
export function at(lut: Lut, c: V3): V3 {
  const { size, data } = lut;
  const top = size - 1;
  const p = c.map((v) => Math.min(top, Math.max(0, v * top)));
  const lo = p.map((v) => Math.min(top - 1, Math.floor(v)));
  const [tr, tg, tb] = p.map((v, i) => v - (lo[i] as number)) as V3;
  const base = (((lo[2] as number) * size + (lo[1] as number)) * size + (lo[0] as number)) * 3;
  const [dr, dg, db] = [3, size * 3, size * size * 3];
  const out: V3 = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const v = (o: number) => data[base + o + ch] as number;
    const c00 = v(0) + tr * (v(dr) - v(0));
    const c10 = v(dg) + tr * (v(dg + dr) - v(dg));
    const c01 = v(db) + tr * (v(db + dr) - v(db));
    const c11 = v(db + dg) + tr * (v(db + dg + dr) - v(db + dg));
    const c0 = c00 + tg * (c10 - c00);
    const c1 = c01 + tg * (c11 - c01);
    out[ch] = c0 + tb * (c1 - c0);
  }
  return out;
}

/** A lattice of `size` points a side with `f` at each, red fastest, as a `.cube` orders them. */
export function lattice(size: number, f: (c: V3) => V3): Lut {
  const data = new Float64Array(size ** 3 * 3);
  const top = size - 1;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++)
        data.set(f([r / top, g / top, b / top]), ((b * size + g) * size + r) * 3);
  return { size, data };
}

const TAU = 0.1;
const MU = 1e-4;

/** One fit at `size`: the offset from the prior at each point, from `init` if given. */
function solve(s: ReturnType<typeof bin>, prior: Lut, lambda: number, init?: Lut): Float64Array {
  const { size } = prior;
  const N = size ** 3;
  const { idx, wt } = corners(s.x, size);
  const n = s.w.length;
  const density = new Float64Array(N);
  for (let i = 0; i < n * 8; i++) {
    const q = idx[i] as number;
    density[q] = (density[q] as number) + (s.w[Math.floor(i / 8)] as number) * (wt[i] as number);
  }
  let filled = 0;
  let sum = 0;
  for (const d of density) if (d > 0) [filled, sum] = [filled + 1, sum + d];
  const scale = filled / (sum || 1);
  const w = s.w.map((v) => v * scale);
  const rho = density.map((d) => MU / (1 + (d * scale) / TAU));
  const degree = (p: number) => {
    const [r, g, b] = [p % size, Math.floor(p / size) % size, Math.floor(p / size / size)];
    return [r, g, b].reduce((a, v) => a + (v > 0 ? 1 : 0) + (v < size - 1 ? 1 : 0), 0);
  };
  const diag = new Float64Array(N);
  for (let i = 0; i < n * 8; i++) {
    const q = idx[i] as number;
    diag[q] = (diag[q] as number) + (w[Math.floor(i / 8)] as number) * (wt[i] as number) ** 2;
  }
  for (let p = 0; p < N; p++)
    diag[p] = (diag[p] as number) + lambda * degree(p) + (rho[p] as number);
  const rho3 = Float64Array.from({ length: N * 3 }, (_, p) => rho[Math.floor(p / 3)] as number);
  const diag3 = Float64Array.from({ length: N * 3 }, (_, p) => diag[Math.floor(p / 3)] as number);
  // A·d for three channels at once (d and out are N×3): the data term, the prior's pull, the Laplacian.
  const apply = (d: Float64Array, out: Float64Array) => {
    for (let p = 0; p < N * 3; p++) out[p] = (rho3[p] as number) * (d[p] as number);
    for (let i = 0; i < n; i++) {
      let [v0, v1, v2] = [0, 0, 0];
      for (let k = 0; k < 8; k++) {
        const q = (idx[i * 8 + k] as number) * 3;
        const b = wt[i * 8 + k] as number;
        v0 += b * (d[q] as number);
        v1 += b * (d[q + 1] as number);
        v2 += b * (d[q + 2] as number);
      }
      const wi = w[i] as number;
      for (let k = 0; k < 8; k++) {
        const q = (idx[i * 8 + k] as number) * 3;
        const b = wi * (wt[i * 8 + k] as number);
        out[q] = (out[q] as number) + b * v0;
        out[q + 1] = (out[q + 1] as number) + b * v1;
        out[q + 2] = (out[q + 2] as number) + b * v2;
      }
    }
    const [sg, sb] = [size * 3, size * size * 3];
    for (let b = 0, p = 0; b < size; b++)
      for (let g = 0; g < size; g++)
        for (let r = 0; r < size; r++, p += 3)
          for (let c = p; c < p + 3; c++) {
            const v = d[c] as number;
            let lap = 0;
            if (r > 0) lap += v - (d[c - 3] as number);
            if (r < size - 1) lap += v - (d[c + 3] as number);
            if (g > 0) lap += v - (d[c - sg] as number);
            if (g < size - 1) lap += v - (d[c + sg] as number);
            if (b > 0) lap += v - (d[c - sb] as number);
            if (b < size - 1) lap += v - (d[c + sb] as number);
            out[c] = (out[c] as number) + lambda * lap;
          }
  };
  const rhs = new Float64Array(N * 3);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++) {
      let pr = 0;
      for (let k = 0; k < 8; k++)
        pr +=
          (wt[i * 8 + k] as number) * (prior.data[(idx[i * 8 + k] as number) * 3 + c] as number);
      const r = ((s.y[i * 3 + c] as number) - pr) * (w[i] as number);
      for (let k = 0; k < 8; k++) {
        const q = (idx[i * 8 + k] as number) * 3 + c;
        rhs[q] = (rhs[q] as number) + r * (wt[i * 8 + k] as number);
      }
    }
  // Preconditioned conjugate gradient, each channel its own step lengths.
  const x = new Float64Array(N * 3);
  if (init)
    for (let p = 0; p < N * 3; p++) x[p] = (init.data[p] as number) - (prior.data[p] as number);
  const Ax = new Float64Array(N * 3);
  apply(x, Ax);
  const r = rhs.map((v, p) => v - (Ax[p] as number));
  const z = r.map((v, p) => v / (diag3[p] as number));
  const dir = Float64Array.from(z);
  const dot = (a: Float64Array, b: Float64Array) => {
    let [s0, s1, s2] = [0, 0, 0];
    for (let p = 0; p < N * 3; p += 3) {
      s0 += (a[p] as number) * (b[p] as number);
      s1 += (a[p + 1] as number) * (b[p + 1] as number);
      s2 += (a[p + 2] as number) * (b[p + 2] as number);
    }
    return [s0, s1, s2];
  };
  let rz = dot(r, z);
  const stop = dot(rhs, rhs).map((v) => 1e-8 * v);
  const Ad = new Float64Array(N * 3);
  for (let it = 0; it < 300; it++) {
    const rr = dot(r, r);
    if (rr.every((v, c) => v <= (stop[c] as number))) break;
    apply(dir, Ad);
    const dAd = dot(dir, Ad);
    const alpha = rz.map((v, c) => v / ((dAd[c] as number) || 1));
    for (let p = 0; p < N * 3; p++) {
      const al = alpha[p % 3] as number;
      x[p] = (x[p] as number) + al * (dir[p] as number);
      r[p] = (r[p] as number) - al * (Ad[p] as number);
      z[p] = (r[p] as number) / (diag3[p] as number);
    }
    const next = dot(r, z);
    const beta = next.map((v, c) => v / ((rz[c] as number) || 1));
    for (let p = 0; p < N * 3; p++)
      dir[p] = (z[p] as number) + (beta[p % 3] as number) * (dir[p] as number);
    rz = next;
  }
  return x;
}

/** Whether `lut`'s greys stay in order and no cell folds, its steepest slope and its largest shift. */
export function check(lut: Lut): Checks {
  const { size, data } = lut;
  const top = size - 1;
  const node = (r: number, g: number, b: number) => ((b * size + g) * size + r) * 3;
  let monotone = true;
  let last = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < size; i++) {
    const p = node(i, i, i);
    const y =
      0.2126 * (data[p] as number) +
      0.7152 * (data[p + 1] as number) +
      0.0722 * (data[p + 2] as number);
    if (y < last - 1e-6) monotone = false;
    last = Math.max(last, y);
  }
  const corners = [0, 3, size * 3, size * 3 + 3].flatMap((e) => [e, e + size * size * 3]);
  const inside = (o: number) =>
    [0, 1, 2].every((ch) => {
      const mid = corners.reduce((s, e) => s + (data[o + e + ch] as number), 0) / 8;
      return mid >= 0 && mid <= 1;
    });
  let folds = 0;
  let maxSlope = 0;
  const steps = [3, size * 3, size * size * 3];
  for (let b = 0; b < top; b++)
    for (let g = 0; g < top; g++)
      for (let r = 0; r < top; r++) {
        const o = node(r, g, b);
        // Each axis's mean difference over the cell's four parallel edges.
        const J = steps.map((st, a) => {
          const others = steps.filter((_, k) => k !== a);
          const edges = [
            0,
            others[0] as number,
            others[1] as number,
            (others[0] as number) + (others[1] as number),
          ];
          return [0, 1, 2].map(
            (ch) =>
              edges.reduce(
                (s, e) => s + (data[o + e + st + ch] as number) - (data[o + e + ch] as number),
                0,
              ) *
              (top / 4),
          );
        }) as [V3, V3, V3];
        const [x, y, z] = J;
        const det =
          x[0] * (y[1] * z[2] - y[2] * z[1]) -
          x[1] * (y[0] * z[2] - y[2] * z[0]) +
          x[2] * (y[0] * z[1] - y[1] * z[0]);
        // A cell whose colours land outside 0-1 is clipped onto the gamut's
        // edge by the render, so it can't show as colours swapping places.
        if (det < -1e-9 && inside(o)) folds++;
        for (const col of J) for (const v of col) maxSlope = Math.max(maxSlope, Math.abs(v));
      }
  let maxShift = 0;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const p = node(r, g, b);
        const out: V3 = [data[p] as number, data[p + 1] as number, data[p + 2] as number];
        maxShift = Math.max(
          maxShift,
          deltaE2000(displayToLab([r / top, g / top, b / top]), displayToLab(out)),
        );
      }
  return { monotone, folds, maxSlope: r9(maxSlope), maxShift: r9(maxShift) };
}

/**
 * The 33³ LUT that sends `xs` to `ys` (display RGB, 3 numbers each, weights
 * `w`), `prior` where there are none. `smoothness` 0 to 1 sets the
 * Laplacian's weight from 1e-4 to 1e-1; a fold raises it tenfold and fits
 * again, at most `refits` times.
 */
export function regress(
  xs: Float64Array,
  ys: Float64Array,
  w: Float64Array,
  prior: (c: V3) => V3,
  smoothness: number,
  refits = 3,
): { lut: Lut; checks: Checks } {
  const s = bin(xs, ys, w);
  const coarsePrior = lattice(17, prior);
  const finePrior = lattice(33, prior);
  let lambda = 10 ** (-4 + 3 * smoothness);
  for (let attempt = 0; ; attempt++) {
    const coarse = solve(s, coarsePrior, lambda);
    const c: Lut = { size: 17, data: coarsePrior.data.map((v, i) => v + (coarse[i] as number)) };
    const fine = solve(
      s,
      finePrior,
      lambda,
      lattice(33, (x) => at(c, x)),
    );
    // Checked before clipping to 0-1: clipping flattens cells, it doesn't turn them inside out.
    const free: Lut = { size: 33, data: finePrior.data.map((v, i) => v + (fine[i] as number)) };
    const checks = check(free);
    const lut: Lut = { size: 33, data: free.data.map((v) => r9(Math.min(1, Math.max(0, v)))) };
    if (!checks.folds || attempt >= refits) return { lut, checks };
    lambda *= 10;
  }
}
