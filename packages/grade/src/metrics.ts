/**
 * Colour metrics (#564, docs/COLOUR_PLAN.md F4): one picture's read in
 * Oklab, and a clip against a reference (docs/COLOUR_RESEARCH.md §8). The
 * same samples give the same numbers on every run.
 */
import {
  deltaE2000,
  displayToLab,
  displayToOklab,
  hueDelta,
  isSkinRgb,
  SKIN_MIN,
  toLch,
  zoneWeights,
} from "./colour.ts";
import type { ColourRead, Metrics, Samples, Spread, Zone } from "./index.ts";
import type { V3 } from "./inputs.ts";
import { comparePalettes, palette } from "./palette.ts";
import { ks, slicedW2, w1, w2of } from "./sliced.ts";
import { kmeans, quantiles, random } from "./stats.ts";

/** A just-noticeable difference: ΔE_OK of 0.02 (CSS Color 4). */
export const JND = 0.02;

/**
 * Most pixels measured from one set of samples, picked by a seeded draw.
 * ponytail: a fixed sample, enough for quantiles and k-means at about 0.3 s
 * a compare; raise it if a metric's run-to-run spread over shifted frames matters.
 */
const MOST = 1 << 16;

/** The pixels measured: their display RGB and Oklab, three numbers each. */
type Cloud = { rgb: Float64Array; lab: Float64Array; n: number };

/** Which pixels of `n` are measured: all of them, or `MOST` drawn with seed 1. */
function picks(n: number): Uint32Array {
  if (n <= MOST) return Uint32Array.from({ length: n }, (_, i) => i);
  const r = random(1);
  return Uint32Array.from({ length: MOST }, () => Math.floor(r() * n));
}

function cloud(s: Samples): Cloud {
  const total = Math.floor(s.rgb.length / 3);
  if (!total) throw new Error("No pixels to measure.");
  const idx = picks(total);
  const n = idx.length;
  const rgb = new Float64Array(n * 3);
  const lab = new Float64Array(n * 3);
  for (let k = 0; k < n; k++) {
    const i = (idx[k] as number) * 3;
    const c: V3 = [s.rgb[i] as number, s.rgb[i + 1] as number, s.rgb[i + 2] as number];
    rgb.set(c, k * 3);
    lab.set(displayToOklab(c), k * 3);
  }
  return { rgb, lab, n };
}

/** Every `dim`-th number from `at`. */
const channel = (v: Float64Array, at: number, dim = 3) =>
  Float64Array.from({ length: v.length / dim }, (_, i) => v[i * dim + at] as number);

/** Hasler and Süsstrunk's M on 0-1 display RGB, `n` colours of three numbers. */
export function colourfulness({ rgb, n }: { rgb: ArrayLike<number>; n: number }): number {
  let [srg, syb, qrg, qyb] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const [r, g, b] = [rgb[i * 3] as number, rgb[i * 3 + 1] as number, rgb[i * 3 + 2] as number];
    const [rg, yb] = [r - g, 0.5 * (r + g) - b];
    [srg, syb, qrg, qyb] = [srg + rg, syb + yb, qrg + rg * rg, qyb + yb * yb];
  }
  const [mrg, myb] = [srg / n, syb / n];
  const sd = Math.sqrt(Math.max(0, qrg / n - mrg * mrg) + Math.max(0, qyb / n - myb * myb));
  return sd + 0.3 * Math.hypot(mrg, myb);
}

const ZONE_NAMES: Zone[] = ["shadows", "mids", "highlights"];

function readCloud(c: Cloud): ColourRead {
  const { rgb, lab, n } = c;
  const L = channel(lab, 0);
  const [black, p25, median, p75, white] = quantiles(L, [0.005, 0.25, 0.5, 0.75, 0.995]) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const sums = ZONE_NAMES.map(() => [0, 0, 0, 0]);
  const skin = [0, 0, 0, 0, 0]; // count, a, b, chroma, L
  for (let i = 0; i < n; i++) {
    const p: V3 = [lab[i * 3] as number, lab[i * 3 + 1] as number, lab[i * 3 + 2] as number];
    zoneWeights(p[0]).forEach((w, z) => {
      const s = sums[z] as number[];
      for (let x = 0; x < 3; x++) s[x] = (s[x] as number) + w * (p[x] as number);
      s[3] = (s[3] as number) + w;
    });
    if (isSkinRgb([rgb[i * 3] as number, rgb[i * 3 + 1] as number, rgb[i * 3 + 2] as number])) {
      const add = [1, p[1], p[2], Math.hypot(p[1], p[2]), p[0]];
      for (let x = 0; x < 5; x++) skin[x] = (skin[x] as number) + (add[x] as number);
    }
  }
  const zones = Object.fromEntries(
    ZONE_NAMES.map((z, k) => {
      const [sl, sa, sb, w] = sums[k] as [number, number, number, number];
      const d = w || 1;
      return [z, { L: sl / d, a: sa / d, b: sb / d, share: w / n }];
    }),
  ) as ColourRead["zones"];
  const [count, sa, sb, sc, sl] = skin as [number, number, number, number, number];
  const read: ColourRead = {
    black,
    median,
    white,
    contrast: p75 - p25,
    zones,
    palette: palette(lab),
    colourfulness: colourfulness(c),
  };
  if (count / n >= SKIN_MIN)
    read.skin = {
      share: count / n,
      hue: toLch([0, sa / count, sb / count])[2],
      chroma: sc / count,
      L: sl / count,
    };
  return read;
}

/** `s`'s colour, as `ColourRead` describes it. */
export function read(s: Samples): ColourRead {
  return readCloud(cloud(s));
}

/**
 * `lab` redrawn so each k-means cluster (k 12, seed 1) weighs the square
 * root of its share: systematic resampling, as many points as went in.
 */
function balanced(lab: Float64Array): Float64Array {
  const { shares, labels } = kmeans(lab, 3, 12, { seed: 1 });
  const n = labels.length;
  const counts = new Float64Array(shares.length);
  for (const j of labels) counts[j] = (counts[j] as number) + 1;
  const weight = shares.map((s, j) => Math.sqrt(s) / (counts[j] as number));
  let total = 0;
  for (const j of labels) total += weight[j] as number;
  const out = new Float64Array(n * 3);
  let [seen, i] = [weight[labels[0] as number] as number, 0];
  for (let k = 0; k < n; k++) {
    const want = ((k + 0.5) / n) * total;
    while (seen < want && i < n - 1) seen += weight[labels[++i] as number] as number;
    out.set(lab.subarray(i * 3, i * 3 + 3), k * 3);
  }
  return out;
}

/** Mean, 95th percentile and largest of `v`. */
function spread(v: Float64Array): Spread {
  const [p95 = 0] = quantiles(v, [0.95]);
  return {
    mean: v.reduce((a, b) => a + b, 0) / v.length,
    p95,
    max: v.reduce((a, b) => Math.max(a, b), 0),
  };
}

/** `clip` against `reference`; `paired` when they're the same pixels, which adds ΔE2000 pixel by pixel. */
export function compare(clip: Samples, reference: Samples, paired = false): Metrics {
  const [c, r] = [cloud(clip), cloud(reference)];
  const [rc, rr] = [readCloud(c), readCloud(r)];
  const [Lc, Lr] = [channel(c.lab, 0), channel(r.lab, 0)];
  const ab = (lab: Float64Array) =>
    Float64Array.from({ length: (lab.length / 3) * 2 }, (_, i) => {
      return lab[Math.floor(i / 2) * 3 + 1 + (i % 2)] as number;
    });
  const zones = Object.fromEntries(
    ZONE_NAMES.map((z) => {
      const [x, y] = [rc.zones[z], rr.zones[z]];
      const [, cx, hx] = toLch([x.L, x.a, x.b]);
      const [, cy, hy] = toLch([y.L, y.a, y.b]);
      return [
        z,
        { da: x.a - y.a, db: x.b - y.b, dl: x.L - y.L, dh: hueDelta(hy, hx), dc: cx - cy },
      ];
    }),
  ) as Metrics["zones"];
  const metrics: Metrics = {
    clip: rc,
    reference: rr,
    sw: slicedW2(c.lab, r.lab, 3) / JND,
    swGrade: slicedW2(balanced(c.lab), balanced(r.lab), 3) / JND,
    swTone: w2of(Lc, Lr) / JND,
    swColour: slicedW2(ab(c.lab), ab(r.lab), 2) / JND,
    tone: { w1: w1(Lc, Lr), ks: ks(Lc, Lr), curveDist: w1(Lc, Lr, true) },
    zones,
    palette: comparePalettes(rc.palette, rr.palette),
  };
  if (rc.skin && rr.skin)
    metrics.skin = {
      dh: hueDelta(rr.skin.hue, rc.skin.hue),
      cRatio: rc.skin.chroma / rr.skin.chroma,
      dl: rc.skin.L - rr.skin.L,
    };
  if (paired) {
    if (clip.rgb.length !== reference.rgb.length)
      throw new Error("Paired samples must be the same pixels: their sizes differ.");
    const de = new Float64Array(c.n);
    for (let i = 0; i < c.n; i++) {
      const at = (v: Float64Array) =>
        [v[i * 3] as number, v[i * 3 + 1] as number, v[i * 3 + 2] as number] as V3;
      de[i] = deltaE2000(displayToLab(at(c.rgb)), displayToLab(at(r.rgb)));
    }
    metrics.de00 = spread(de);
  }
  return metrics;
}

/**
 * Banding (#578): of the 8-bit luma levels (whole numbers 0-255) between
 * `codes`' 1st and 99th percentiles, the share that are starved, holding
 * under a quarter of the mean of the seven levels round them, each level
 * weighed by that mean, so a stretch where most pixels sit counts most. A
 * grade that stretches a smooth gradient by a slope `s` starves about
 * `1 − 1/s` of it, and the steps between the levels left show as rings. A
 * level that a few pixels reach still counts as starved, so millions of
 * pixels can't hide a comb. NaN when there's nothing to read: a span under
 * 5 levels, or under 100 pixels a level (flat colours, not a gradient).
 */
export function banding(codes: ArrayLike<number>): number {
  const [lo, hi] = quantiles(codes, [0.01, 0.99]).map(Math.round) as [number, number];
  const span = hi - lo + 1;
  if (!(span >= 5 && codes.length >= 100 * span)) return Number.NaN;
  const count = new Float64Array(256);
  for (let i = 0; i < codes.length; i++)
    count[codes[i] as number] = (count[codes[i] as number] as number) + 1;
  let [starved, total] = [0, 0];
  for (let c = lo; c <= hi; c++) {
    // The window reaches past the span: clipped to it, the last level of a
    // dark tail that thins out was measured against the full levels above alone.
    const [a, b] = [Math.max(0, c - 3), Math.min(255, c + 3)];
    let near = 0;
    for (let k = a; k <= b; k++) near += count[k] as number;
    const mean = near / (b - a + 1);
    total += mean;
    if ((count[c] as number) < 0.25 * mean) starved += mean;
  }
  return starved / total;
}

/** OkLCh chroma over which a colour is vivid: a flight suit's blue, a red prop, not skin. */
export const VIVID = 0.1;

/**
 * Chroma lost (#578): of the pixels vivid in `before`, the share whose
 * chroma in `after` (the same pixels, graded) fell under half of it. A
 * desaturating look loses none; a blue suit turned grey by a reference with
 * no blue in it loses all of it. 0 when under 0.5% of `before` is vivid.
 */
export function chromaLost(before: ArrayLike<number>, after: ArrayLike<number>): number {
  const n = Math.floor(before.length / 3);
  const chroma = (v: ArrayLike<number>, i: number) => {
    const [, a, b] = displayToOklab([v[i * 3], v[i * 3 + 1], v[i * 3 + 2]] as V3);
    return Math.hypot(a, b);
  };
  let [vivid, lost] = [0, 0];
  for (let i = 0; i < n; i++) {
    const c = chroma(before, i);
    if (c <= VIVID) continue;
    vivid++;
    if (chroma(after, i) < c / 2) lost++;
  }
  return vivid < 0.005 * n ? 0 : lost / vivid;
}
