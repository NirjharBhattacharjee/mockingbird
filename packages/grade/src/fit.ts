/**
 * The editable match (docs/COLOUR_RESEARCH.md §4.8): the full match's LUT
 * read back as grade settings a person can change. Its grey axis gives the
 * colour wheels and a master tone (lift, gamma, gain and offset by
 * Levenberg-Marquardt, the rest as a curve); the clip's colours give the
 * saturation and the hue curves. What the settings can't say is a residual
 * LUT from their output to the full match. `gradePixel` is a black box
 * here, so a setting it doesn't apply yet costs residual, never a wrong
 * picture.
 */
import { gradePixel, type Lut } from "./bake.ts";
import {
  deltaE2000,
  displayToLab,
  displayToOklab,
  hueDelta,
  oklabToDisplay,
  toLch,
  zoneWeights,
} from "./colour.ts";
import { curveOf } from "./curve.ts";
import { r9, solve3 } from "./estimate.ts";
import { GRADE_DEFAULTS, GRADE_RANGES, type Grade, type GradeNumber } from "./index.ts";
import type { V3 } from "./inputs.ts";
import { at, lattice, regress } from "./lattice.ts";
import { quantiles } from "./stats.ts";
import type { Spread } from "./types.ts";

/** The clip's colours as the match reads them: display RGB and weights. */
export type Colours = { rgb: Float64Array; w: Float64Array };

const clampTo = (k: GradeNumber, v: number) =>
  Math.min(GRADE_RANGES[k].max, Math.max(GRADE_RANGES[k].min, v));
const luma = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const grey = (t: number): V3 => [t, t, t];
const num = (v: number) =>
  String(r9(Math.min(1, Math.max(0, v))).toFixed(4)).replace(/\.?0+$/, "") || "0";
const pointsOf = (pts: [number, number][]) => pts.map(([x, y]) => `${num(x)}/${num(y)}`).join(" ");

/** ΔE2000 between `f` and `g` over the colours, weighted. */
export function spread(c: Colours, f: (x: V3) => V3, g: (x: V3) => V3): Spread {
  const n = c.w.length;
  const de = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x: V3 = [c.rgb[i * 3] as number, c.rgb[i * 3 + 1] as number, c.rgb[i * 3 + 2] as number];
    de[i] = deltaE2000(displayToLab(f(x)), displayToLab(g(x)));
  }
  let sum = 0;
  let total = 0;
  for (let i = 0; i < n; i++)
    [sum, total] = [sum + (de[i] as number) * (c.w[i] as number), total + (c.w[i] as number)];
  const [p95] = quantiles(de, [0.95], c.w) as [number];
  return {
    mean: r9(sum / (total || 1)),
    p95: r9(p95 || 0),
    max: r9(de.reduce((a, v) => Math.max(a, v), 0)),
  };
}

/** Levenberg-Marquardt on residuals `r(p)`, a numeric Jacobian, `p` kept in `lo`..`hi`. */
function levenberg(
  r: (p: number[]) => number[],
  p0: number[],
  lo: number[],
  hi: number[],
): number[] {
  let p = p0.map((v, i) => Math.min(hi[i] as number, Math.max(lo[i] as number, v)));
  let mu = 1e-3;
  const cost = (v: number[]) => v.reduce((a, x) => a + x * x, 0);
  let now = r(p);
  for (let it = 0; it < 60; it++) {
    const J = p.map((_, j) => {
      const q = [...p];
      q[j] = (q[j] as number) + 1e-6;
      return r(q).map((v, i) => (v - (now[i] as number)) / 1e-6);
    });
    const k = p.length;
    const A = Array.from({ length: k }, (_, a) =>
      Array.from({ length: k }, (_, b) =>
        (J[a] as number[]).reduce((s, v, i) => s + v * ((J[b] as number[])[i] as number), 0),
      ),
    );
    const g = J.map((col) => col.reduce((s, v, i) => s + v * (now[i] as number), 0));
    // Gaussian elimination on (A + μ·diag A) δ = −g.
    const M = A.map((row, a) => [
      ...row.map((v, b) => v + (a === b ? mu * (v || 1e-9) : 0)),
      -(g[a] as number),
    ]);
    for (let c = 0; c < k; c++) {
      const piv = (M[c] as number[])[c] || 1e-12;
      for (let rr = 0; rr < k; rr++) {
        if (rr === c) continue;
        const f = ((M[rr] as number[])[c] as number) / piv;
        const [row, pivRow] = [M[rr] as number[], M[c] as number[]];
        for (let cc = c; cc <= k; cc++) row[cc] = (row[cc] as number) - f * (pivRow[cc] as number);
      }
    }
    const step = M.map((row, c) => (row[k] as number) / ((row[c] as number) || 1e-12));
    const next = p.map((v, j) =>
      Math.min(hi[j] as number, Math.max(lo[j] as number, v + (step[j] as number))),
    );
    const tried = r(next);
    if (cost(tried) < cost(now)) {
      [p, now, mu] = [next, tried, mu / 3];
      if (step.every((s) => Math.abs(s) < 1e-9)) break;
    } else mu *= 4;
  }
  return p;
}

/** The fewest Fritsch-Butland knots (at most 16) through `h` on `us` within 1/1023, by greedy insertion. */
export function knots(us: number[], h: number[]): string {
  const err = (text: string) => {
    const f = curveOf(text) ?? ((u: number) => u);
    let worst = 0;
    let where = 0;
    us.forEach((u, i) => {
      const e = Math.abs(f(u) - (h[i] as number));
      if (e > worst) [worst, where] = [e, i];
    });
    return { worst, where };
  };
  if (err("").worst < 1 / 1023) return "";
  const chosen = new Set([0, us.length - 1]);
  const text = () =>
    pointsOf([...chosen].sort((a, b) => a - b).map((i) => [us[i] as number, h[i] as number]));
  for (let e = err(text()); e.worst >= 1 / 1023 && chosen.size < 16; e = err(text())) {
    if (chosen.has(e.where)) break;
    chosen.add(e.where);
  }
  return text();
}

/**
 * How hard lift, gamma, gain and offset are held to their defaults: they
 * nearly trade off against each other on one grey axis, and the curve takes
 * whatever they leave, so only a clear need moves them.
 */
const RIDGE = 0.05;

/** The wheels and master tone that give the full match's grey axis. */
function greyAxis(full: Lut, c: Colours): Partial<Grade> {
  const n = 33;
  const ts = Array.from({ length: n }, (_, i) => i / (n - 1));
  const hist = new Float64Array(n);
  for (let i = 0; i < c.w.length; i++) {
    const y = luma([
      c.rgb[i * 3] as number,
      c.rgb[i * 3 + 1] as number,
      c.rgb[i * 3 + 2] as number,
    ]);
    const bin = Math.min(n - 1, Math.max(0, Math.round(y * (n - 1))));
    hist[bin] = (hist[bin] as number) + (c.w[i] as number);
  }
  const total = hist.reduce((a, b) => a + b, 0) || 1;
  const weight = ts.map((_, i) => 0.02 + (hist[i] as number) / total);
  const out = ts.map((t) => displayToOklab(at(full, grey(t))));
  const wheels: Partial<Grade> = {};
  const m = new Array(9).fill(0);
  const va: V3 = [0, 0, 0];
  const vb: V3 = [0, 0, 0];
  out.forEach(([L, a, b], i) => {
    const z = zoneWeights(L);
    const w = weight[i] as number;
    for (let r = 0; r < 3; r++) {
      const zr = z[r] as number;
      for (let k = 0; k < 3; k++)
        m[r * 3 + k] = (m[r * 3 + k] as number) + w * zr * (z[k] as number);
      va[r] = (va[r] as number) + w * zr * a;
      vb[r] = (vb[r] as number) + w * zr * b;
    }
  });
  for (let r = 0; r < 3; r++) m[r * 4] += 1e-6;
  const [A, B] = [solve3(m, va), solve3(m, vb)];
  // Refined through the wheels themselves: near black and white the gamut
  // fit trims what a wheel adds, so the linear solve above falls short there.
  const WHEELS = ["shadowA", "midA", "highA", "shadowB", "midB", "highB"] as const;
  const greyAt = out.map(([L]) => oklabToDisplay([L, 0, 0]));
  const p = levenberg(
    (q) => {
      const g = {
        ...GRADE_DEFAULTS,
        ...Object.fromEntries(WHEELS.map((k, j) => [k, q[j]])),
      } as Grade;
      return out.flatMap(([, a, b], i) => {
        const [, a2, b2] = displayToOklab(gradePixel(greyAt[i] as V3, g));
        const w = Math.sqrt(weight[i] as number);
        return [w * (a2 - a), w * (b2 - b)];
      });
    },
    [...A, ...B],
    WHEELS.map((k) => GRADE_RANGES[k].min),
    WHEELS.map((k) => GRADE_RANGES[k].max),
  );
  WHEELS.forEach((k, j) => {
    wheels[k] = r9(p[j] as number);
  });
  const target = (t: number) => oklabToDisplay([displayToOklab(at(full, grey(t)))[0], 0, 0])[0];
  const goal = ts.map(target);
  const keys = ["liftM", "gammaM", "gainM", "offsetM"] as const;
  const toneOf = (p: number[]) => {
    const g = { ...GRADE_DEFAULTS, liftM: p[0], gammaM: p[1], gainM: p[2], offsetM: p[3] } as Grade;
    return (t: number) => gradePixel(grey(t), g)[0];
  };
  const pt = levenberg(
    (q) => {
      const f = toneOf(q);
      const data = ts.map((t, i) => Math.sqrt(weight[i] as number) * (f(t) - (goal[i] as number)));
      return [...data, ...q.map((v, j) => RIDGE * (v - GRADE_DEFAULTS[keys[j] as GradeNumber]))];
    },
    keys.map((k) => GRADE_DEFAULTS[k]),
    keys.map((k) => GRADE_RANGES[k].min),
    keys.map((k) => GRADE_RANGES[k].max),
  );
  const tone: Partial<Grade> = Object.fromEntries(keys.map((k, j) => [k, r9(pt[j] as number)]));
  // The rest of the grey axis as a master curve on what lift/gamma/gain/offset give.
  const f = toneOf(pt);
  const us: number[] = [];
  const hs: number[] = [];
  const [u0, u1] = [Math.max(0, f(0)), Math.min(1, f(1))];
  for (let j = 0; j <= 256; j++) {
    const u = u0 + ((u1 - u0) * j) / 256;
    let [lo, hi] = [0, 1];
    for (let it = 0; it < 40; it++) {
      const mid = (lo + hi) / 2;
      if (f(mid) < u) lo = mid;
      else hi = mid;
    }
    us.push(u);
    hs.push(target((lo + hi) / 2));
  }
  return { ...wheels, ...tone, curve: u1 > u0 ? knots(us, hs) : "" };
}

/** A grade's settings baked to a lattice, through `gradePixel` as the render's LUT does. */
const bakeSettings = (settings: Partial<Grade>) => {
  // One object for every point: `gradePixel` builds its stages once per grade object.
  const g = { ...GRADE_DEFAULTS, ...settings } as Grade;
  return lattice(33, (x) => gradePixel(x, g));
};

const colourAt = (c: Colours, i: number): V3 => [
  c.rgb[i * 3] as number,
  c.rgb[i * 3 + 1] as number,
  c.rgb[i * 3 + 2] as number,
];

/** Saturation by the constrained fit: the one factor about luma that best gives the full match. */
function saturation(settings: Lut, full: Lut, c: Colours): number {
  let [num0, den] = [0, 0];
  for (let i = 0; i < c.w.length; i++) {
    const v = at(settings, colourAt(c, i));
    const t = at(full, colourAt(c, i));
    const y = luma(v);
    const w = c.w[i] as number;
    for (let k = 0; k < 3; k++) {
      num0 += w * ((v[k] as number) - y) * ((t[k] as number) - y);
      den += w * ((v[k] as number) - y) ** 2;
    }
  }
  return r9(clampTo("saturation", den > 1e-9 ? num0 / den : 1));
}

/** The hue curves from 24 hue bins of what's left, as 12 points each, or `""` where nothing's left. */
function hueCurves(settings: Lut, full: Lut, c: Colours): Partial<Grade> {
  const bins = 24;
  const sums = Array.from({ length: bins }, () => [0, 0, 0, 0]);
  for (let i = 0; i < c.w.length; i++) {
    const [Lo, Co, ho] = toLch(displayToOklab(at(settings, colourAt(c, i))));
    const [Lm, Cm, hm] = toLch(displayToOklab(at(full, colourAt(c, i))));
    if (Co < 0.03 || Cm < 0.005) continue;
    const s = sums[Math.floor(ho / (360 / bins)) % bins] as number[];
    const w = c.w[i] as number;
    s[0] = (s[0] as number) + w * hueDelta(ho, hm);
    s[1] = (s[1] as number) + w * Math.log(Cm / Co);
    s[2] = (s[2] as number) + (w * (Lm - Lo)) / (0.4 * Math.min(1, Co / 0.1));
    s[3] = (s[3] as number) + w;
  }
  const total = sums.reduce((a, s) => a + (s[3] as number), 0) || 1;
  const pairs = Array.from({ length: 12 }, (_, k) => {
    const [a, b] = [sums[2 * k] as number[], sums[2 * k + 1] as number[]];
    const w = (a[3] as number) + (b[3] as number);
    if (w < 0.002 * total) return [0, 0, 0];
    return [0, 1, 2].map((j) => ((a[j] as number) + (b[j] as number)) / w);
  });
  const curve = (j: number, y: (v: number) => number, enough: number) => {
    const ys = pairs.map((p) => Math.min(1, Math.max(0, y(p[j] as number))));
    if (ys.every((v) => Math.abs(v - 0.5) < enough)) return "";
    return pointsOf(ys.map((v, k) => [(k + 0.5) / 12, v]));
  };
  return {
    hueHue: curve(0, (d) => 0.5 + d / 120, 0.004),
    hueSat: curve(1, (l) => 0.5 * Math.exp(l), 0.005),
    hueLuma: curve(2, (d) => 0.5 + d, 0.005),
  };
}

/**
 * `full` as settings and a residual LUT. The LUT is left out when the
 * settings alone are within ΔE2000 1 of the full match everywhere.
 */
export function editable(
  full: Lut,
  c: Colours,
  smoothness: number,
): { settings: Partial<Grade>; residual: Spread; lut?: Lut } {
  let settings = greyAxis(full, c);
  settings.saturation = saturation(bakeSettings(settings), full, c);
  settings = { ...settings, ...hueCurves(bakeSettings(settings), full, c) };
  const baked = bakeSettings(settings);
  const residual = spread(
    c,
    (x) => at(baked, x),
    (x) => at(full, x),
  );
  if (residual.max < 1) return { settings, residual };
  const n = c.w.length;
  const xs = new Float64Array(n * 3);
  const ys = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    xs.set(at(baked, colourAt(c, i)), i * 3);
    ys.set(at(full, colourAt(c, i)), i * 3);
  }
  return { settings, residual, lut: regress(xs, ys, c.w, (x) => x, smoothness).lut };
}
