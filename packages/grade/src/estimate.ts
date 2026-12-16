/**
 * What a reference's grade is, told apart from its content
 * (docs/COLOUR_RESEARCH.md §4.1 to §4.3 and §5): pixels in Oklab, cues per
 * shot (tone, the tint of near-neutral pixels by zone, chroma about that
 * neutral, skin), and their agreement across shots shrinking each cue
 * toward no change.
 */
import { displayToOklab, isSkin, SKIN_MIN, toLch, zoneWeights } from "./colour.ts";
import type { V3 } from "./inputs.ts";
import { kmeans, mad, median, quantiles } from "./stats.ts";
import type { Samples } from "./types.ts";

/** A statistic rounded to 1e-9, so a last-bit difference in `Math.cbrt` can't reach the `.cube`. */
export const r9 = (v: number) => Math.round(v * 1e9) / 1e9;

/** Some of a `Samples`' pixels: display RGB, Oklab, a cluster-balanced weight, clipped or not, shot. */
export type Pixels = {
  n: number;
  rgb: Float64Array;
  lab: Float64Array;
  /** Each k-means cluster (k 12) weighs the square root of its share; mean 1. */
  w: Float64Array;
  /** Any channel at or past 0.995 or 0.005: left out of the chroma statistics. */
  clipped: Uint8Array;
  shot: Int32Array;
};

/** At most `most` pixels of `s`, spread evenly over its frames. */
export function pixels(s: Samples, most = 40000): Pixels {
  const total = Math.floor(s.rgb.length / 3);
  const per = Math.max(1, s.width * s.height);
  const n = Math.min(total, most);
  const p: Pixels = {
    n,
    rgb: new Float64Array(n * 3),
    lab: new Float64Array(n * 3),
    w: new Float64Array(n),
    clipped: new Uint8Array(n),
    shot: new Int32Array(n),
  };
  for (let k = 0; k < n; k++) {
    const i = Math.floor(((k + 0.5) * total) / n);
    const c: V3 = [s.rgb[i * 3] as number, s.rgb[i * 3 + 1] as number, s.rgb[i * 3 + 2] as number];
    p.rgb.set(c, k * 3);
    p.lab.set(displayToOklab(c).map(r9), k * 3);
    p.clipped[k] = c.some((v) => v >= 0.995 || v <= 0.005) ? 1 : 0;
    p.shot[k] = s.shots[Math.floor(i / per)] ?? 0;
  }
  const { shares, labels } = kmeans(p.lab, 3, 12, { seed: 1 });
  for (let k = 0; k < n; k++) {
    const share = shares[labels[k] as number] as number;
    p.w[k] = share > 0 ? Math.sqrt(share) / share : 0;
  }
  const mean = p.w.reduce((a, b) => a + b, 0) / (n || 1);
  for (let k = 0; k < n; k++) p.w[k] = r9((p.w[k] as number) / (mean || 1));
  return p;
}

/** A zone function of L: shadows, mids, highlights, as `zoneWeights` mixes them. */
export type Zoned = V3;
export const atZone = (z: Zoned, L: number) => {
  const w = zoneWeights(L);
  return w[0] * z[0] + w[1] * z[1] + w[2] * z[2];
};

/** The tint near-neutral pixels have across L: a and b as zone functions. */
export type Neutral = { a: Zoned; b: Zoned };

type M3 = [number, number, number, number, number, number, number, number, number];
const det3 = (m: number[]) => {
  const [a, b, c, d, e, f, g, h, i] = m as M3;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
};

/** Solves the 3×3 system `m x = v` (Cramer's rule; `m` symmetric positive definite here). */
export function solve3(m: number[], v: V3): V3 {
  const det = det3(m);
  if (!det) return [0, 0, 0];
  const col = (k: number) => {
    const n = [...m];
    for (let r = 0; r < 3; r++) n[r * 3 + k] = v[r] as number;
    return det3(n) / det;
  };
  return [col(0), col(1), col(2)];
}

/**
 * The neutral line of the pixels `idx`: iteratively reweighted least squares
 * of their a and b on the zone weights of their L. It starts from the
 * low-chroma pixels, the darkest 3% and the brightest unclipped 3% (the
 * anchors that are close to neutral in an ungraded picture), then trusts
 * each pixel by how near the line it lies, so coloured content drops out.
 */
export function neutral(p: Pixels, idx: number[]): Neutral {
  const use = idx.filter((i) => !p.clipped[i]);
  const Ls = Float64Array.from(use, (i) => p.lab[i * 3] as number);
  const [lo, hi] = quantiles(Ls, [0.03, 0.97]) as [number, number];
  const W = use.map((i) => zoneWeights(p.lab[i * 3] as number));
  let omega = use.map((i, k) => {
    const C = Math.hypot(p.lab[i * 3 + 1] as number, p.lab[i * 3 + 2] as number);
    const anchor = (Ls[k] as number) <= lo || (Ls[k] as number) >= hi;
    return (p.w[i] as number) * (anchor ? 1 : Math.exp(-((C / 0.04) ** 2)));
  });
  let fit: Neutral = { a: [0, 0, 0], b: [0, 0, 0] };
  for (const sigma of [0.04, 0.03, 0.02, 0.015, 0.015, 0.015]) {
    const m = new Array(9).fill(0);
    const va: V3 = [0, 0, 0];
    const vb: V3 = [0, 0, 0];
    let total = 0;
    use.forEach((i, k) => {
      const o = omega[k] as number;
      const [w0, w1, w2] = W[k] as V3;
      const w = [w0, w1, w2];
      total += o;
      for (let r = 0; r < 3; r++) {
        const wr = w[r] as number;
        for (let c = 0; c < 3; c++)
          m[r * 3 + c] = (m[r * 3 + c] as number) + o * wr * (w[c] as number);
        va[r] = (va[r] as number) + o * wr * (p.lab[i * 3 + 1] as number);
        vb[r] = (vb[r] as number) + o * wr * (p.lab[i * 3 + 2] as number);
      }
    });
    if (!(total > 0)) break;
    for (let r = 0; r < 3; r++) m[r * 4] += 1e-3 * total;
    fit = { a: solve3(m, va), b: solve3(m, vb) };
    omega = use.map((i, k) => {
      const L = Ls[k] as number;
      const r = Math.hypot(
        (p.lab[i * 3 + 1] as number) - atZone(fit.a, L),
        (p.lab[i * 3 + 2] as number) - atZone(fit.b, L),
      );
      return (p.w[i] as number) * Math.exp(-((r / sigma) ** 2));
    });
  }
  // How much of the picture lies on the line. Footage reads 0.13 to 0.4 here;
  // colour bars, with every grey clipped, about 0.03, and the line through
  // what's left is noise. Under 0.05 there's no tint to find, over 0.1 all of it.
  const all = idx.reduce((a, i) => a + (p.w[i] as number), 0) || 1;
  const on = omega.reduce((a, v) => a + v, 0) / all;
  const trust = Math.min(1, Math.max(0, (on - 0.05) / 0.05));
  return {
    a: fit.a.map((v) => r9(v * trust)) as Zoned,
    b: fit.b.map((v) => r9(v * trust)) as Zoned,
  };
}

/** A pixel's chroma about the neutral line, as (a, b). */
export function chroma(p: Pixels, i: number, n: Neutral): [number, number] {
  const L = p.lab[i * 3] as number;
  return [
    (p.lab[i * 3 + 1] as number) - atZone(n.a, L),
    (p.lab[i * 3 + 2] as number) - atZone(n.b, L),
  ];
}

/** A symmetric 2×2 matrix [xx, xy, yy]. */
export type Sym = V3;

export const SECTORS = 12;

/** One shot's cues (§5). */
export type Cues = {
  /** How many pixels: shots weigh by their length. */
  count: number;
  black: number;
  white: number;
  median: number;
  contrast: number;
  neutral: Neutral;
  /** Per zone, the second moment of chroma about the neutral line. */
  moments: [Sym, Sym, Sym];
  /** Chroma ratio's base: each 30° hue sector's weighted median chroma, NaN with too few pixels. */
  sectors: number[];
  /** Skin's OkLCh hue in degrees (found with the neutral line taken out), when at least `SKIN_MIN` of the shot is skin. */
  skin?: number;
};

/** The cues of pixels `idx`, about neutral line `given` if there is one, else their own. */
export function cues(p: Pixels, idx: number[], given?: Neutral): Cues {
  const Ls = Float64Array.from(idx, (i) => p.lab[i * 3] as number);
  const [black, p25, med, p75, white] = quantiles(Ls, [0.005, 0.25, 0.5, 0.75, 0.995]) as number[];
  const n = given ?? neutral(p, idx);
  const moments: [Sym, Sym, Sym] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const mass = [0, 0, 0];
  const byHue: number[][] = Array.from({ length: SECTORS }, () => []);
  const hueW: number[][] = Array.from({ length: SECTORS }, () => []);
  let skinX = 0;
  let skinY = 0;
  let skinCount = 0;
  let total = 0;
  for (const i of idx) {
    if (p.clipped[i]) continue;
    const L = p.lab[i * 3] as number;
    const [a, b] = chroma(p, i, n);
    const w = p.w[i] as number;
    total += 1;
    zoneWeights(L).forEach((z, k) => {
      const m = moments[k] as Sym;
      m[0] += w * z * a * a;
      m[1] += w * z * a * b;
      m[2] += w * z * b * b;
      mass[k] = (mass[k] as number) + w * z;
    });
    const [, C, h] = toLch([L, a, b]);
    if (C > 0.02) {
      const s = Math.floor(h / (360 / SECTORS)) % SECTORS;
      (byHue[s] as number[]).push(C);
      (hueW[s] as number[]).push(w);
    }
    if (isSkin([L, a, b])) {
      // Found through the neutral line, measured as it is: the grade's whole effect on skin.
      const t = Math.atan2(p.lab[i * 3 + 2] as number, p.lab[i * 3 + 1] as number);
      skinX += Math.cos(t);
      skinY += Math.sin(t);
      skinCount++;
    }
  }
  moments.forEach((m, k) => {
    for (let j = 0; j < 3; j++) m[j] = r9((m[j] as number) / ((mass[k] as number) || 1));
  });
  const enough = Math.max(20, 0.005 * total);
  const sectors = byHue.map((cs, s) =>
    cs.length >= enough ? r9(median(cs, hueW[s] as number[])) : Number.NaN,
  );
  const hue = (Math.atan2(skinY, skinX) * 180) / Math.PI;
  return {
    count: idx.length,
    black: black as number,
    white: white as number,
    median: med as number,
    contrast: (p75 as number) - (p25 as number),
    neutral: n,
    moments,
    sectors,
    skin: skinCount >= Math.max(20, SKIN_MIN * total) ? r9((hue + 360) % 360) : undefined,
  };
}

/** The pixel indices of each shot, by shot number. */
export function byShot(p: Pixels): number[][] {
  const shots = new Map<number, number[]>();
  for (let i = 0; i < p.n; i++) {
    const s = p.shot[i] as number;
    const list = shots.get(s) ?? [];
    list.push(i);
    shots.set(s, list);
  }
  return [...shots.keys()].sort((a, b) => a - b).map((k) => shots.get(k) as number[]);
}

/** `k` in θ = n + (m − n)·d²/(d² + k·s²): 0 at `contentTolerance` 0, 16 at 1. */
export const shrinkK = (tolerance: number) => 16 * tolerance;

/**
 * How far shots' values sit from their median `m`, as a standard deviation:
 * the MAD from three shots on, the mean absolute deviation for two, whose
 * weighted MAD is always 0 (the median is one of the two).
 */
function spreadOf(values: number[], weights: number[], m: number): number {
  if (values.length < 2) return 0;
  if (values.length > 2) return mad(values, weights);
  const total = (weights[0] as number) + (weights[1] as number) || 1;
  return (
    (1.2533 * values.reduce((a, v, i) => a + (weights[i] as number) * Math.abs(v - m), 0)) / total
  );
}

/**
 * Agreement across shots: each shot's change (a number, or a vector) and
 * its weight, about `at` (the weighted median if not given), shrunk toward
 * no change by how much the shots stray from it (MAD). Gives the shrunk
 * value and its confidence.
 */
export function agree(
  values: number[][],
  weights: number[],
  k: number,
  at?: number[],
): { value: number[]; confidence: number } {
  if (!values.length) return { value: [], confidence: 0 };
  const dims = (values[0] as number[]).length;
  const m: number[] = [];
  let s2 = 0;
  for (let d = 0; d < dims; d++) {
    const col = values.map((v) => v[d] as number);
    m.push(at ? (at[d] as number) : median(col, weights));
    s2 += spreadOf(col, weights, m[d] as number) ** 2;
  }
  const d2 = m.reduce((a, v) => a + v * v, 0);
  const confidence = k * s2 === 0 ? 1 : d2 / (d2 + k * s2);
  return { value: m.map((v) => r9(v * confidence)), confidence: r9(confidence) };
}
