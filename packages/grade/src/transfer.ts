/**
 * The closed-form transfer (docs/COLOUR_RESEARCH.md §4.4): a tone curve by
 * histogram specification on Oklab L, the neutral line moved from the
 * clip's to the reference's, chroma about it mapped zone by zone with a 2×2
 * Monge-Kantorovich map (Pitié and Kokaram 2007), and skin held within
 * `skinLock`.
 */
import { hueDelta, SKIN_HUE, toLch, zoneWeights } from "./colour.ts";
import {
  agree,
  atZone,
  byShot,
  type Cues,
  cues,
  type Neutral,
  type Pixels,
  r9,
  type Sym,
  shrinkK,
} from "./estimate.ts";
import type { V3 } from "./inputs.ts";
import { quantiles } from "./stats.ts";
import type { MatchOptions } from "./types.ts";

export type Plan = {
  /** Oklab L to L, at 257 points from 0 to 1, slope 1 past the ends. */
  tone: Float64Array;
  clip: Neutral;
  ref: Neutral;
  /** Per zone, the chroma map about the neutral line. */
  maps: [Sym, Sym, Sym];
  /** Degrees skin is pulled toward the reference's skin, and how far it may end from there. */
  skinShift: number;
  skinLock: number;
  confidence: Record<string, number>;
};

const GRID = 256;

/** `f` (`GRID + 1` points on 0-1) at `x`, slope 1 past the ends. */
export function tone(f: Float64Array, x: number): number {
  if (x <= 0) return (f[0] as number) + x;
  if (x >= 1) return (f[GRID] as number) + x - 1;
  const at = x * GRID;
  const i = Math.min(GRID - 1, Math.floor(at));
  return (f[i] as number) + (at - i) * ((f[i + 1] as number) - (f[i] as number));
}

/**
 * Histogram specification `f = Q_ref ∘ F_clip` on L, smoothed, made
 * non-decreasing by pool-adjacent-violators and held to slopes 1/6 to 6.
 */
function specify(clip: Pixels, ref: Pixels): Float64Array {
  const ps = Array.from({ length: 1025 }, (_, i) => i / 1024);
  const qc = quantiles(Ls(clip), ps);
  const qr = quantiles(Ls(ref), ps);
  const [c0, c1] = [qc[0] as number, qc[1024] as number];
  const raw = Float64Array.from({ length: GRID + 1 }, (_, j) => {
    const x = j / GRID;
    if (x <= c0) return (qr[0] as number) + x - c0;
    if (x >= c1) return (qr[1024] as number) + x - c1;
    let below = 0;
    while (below < 1024 && (qc[below + 1] as number) < x) below++;
    let upto = below;
    while (upto < 1024 && (qc[upto + 1] as number) <= x) upto++;
    // Between table entries `below` and `below + 1`, or on a run of equal ones.
    const lo = qc[below] as number;
    const hi = qc[below + 1] as number;
    const at = upto > below ? (below + upto + 1) / 2 : below + (hi > lo ? (x - lo) / (hi - lo) : 0);
    const k = Math.min(1023, Math.floor(at));
    return (qr[k] as number) + (at - k) * ((qr[k + 1] as number) - (qr[k] as number));
  });
  const smooth = raw.map((_, j) => {
    const a = raw[Math.max(0, j - 1)] as number;
    const c = raw[Math.min(GRID, j + 1)] as number;
    return (a + 2 * (raw[j] as number) + c) / 4;
  });
  // Pool adjacent violators: blocks of (sum, count) merged until non-decreasing.
  const blocks: [number, number][] = [];
  for (const v of smooth) {
    blocks.push([v, 1]);
    while (blocks.length > 1) {
      const [s1, n1] = blocks[blocks.length - 1] as [number, number];
      const [s0, n0] = blocks[blocks.length - 2] as [number, number];
      if (s0 / n0 <= s1 / n1) break;
      blocks.splice(-2, 2, [s0 + s1, n0 + n1]);
    }
  }
  const mono = blocks.flatMap(([s, n]) => Array<number>(n).fill(s / n));
  const out = new Float64Array(GRID + 1);
  out[0] = mono[0] as number;
  for (let j = 1; j <= GRID; j++) {
    const d = (mono[j] as number) - (mono[j - 1] as number);
    out[j] = (out[j - 1] as number) + Math.min(6 / GRID, Math.max(1 / 6 / GRID, d));
  }
  // Slope limits shift what follows; put the median's level back where the data put it.
  const mid = GRID / 2;
  const shift = (mono[mid] as number) - (out[mid] as number);
  return out.map((v) => r9(v + shift));
}

const sqrtSym = ([p, q, r]: Sym): Sym => {
  const s = Math.sqrt(Math.max(0, p * r - q * q));
  const t = Math.sqrt(p + r + 2 * s) || 1;
  return [(p + s) / t, q / t, (r + s) / t];
};
const invSym = ([p, q, r]: Sym): Sym => {
  const d = p * r - q * q || 1e-12;
  return [r / d, -q / d, p / d];
};
/** a·b·a for symmetric a and b: symmetric again. */
const sandwich = ([a, b, c]: Sym, [p, q, r]: Sym): Sym => {
  const [m00, m01, m10, m11] = [a * p + b * q, a * q + b * r, b * p + c * q, b * q + c * r];
  return [m00 * a + m01 * b, m00 * b + m01 * c, m10 * b + m11 * c];
};
const reg = ([p, q, r]: Sym): Sym => [p + 1e-6, q, r + 1e-6];

/** The linear Monge-Kantorovich map from second moment `s` to `t`: `s^-½ (s^½ t s^½)^½ s^-½`. */
export function mongeKantorovich(s: Sym, t: Sym): Sym {
  const h = sqrtSym(reg(s));
  const hi = invSym(h);
  return sandwich(hi, sqrtSym(sandwich(h, reg(t))));
}

/** `lab` (the clip's colour as read) through the plan, before any refinement or skin hold. */
export function transfer(pl: Plan, [L, a, b]: V3): V3 {
  const L2 = tone(pl.tone, L);
  const ca = a - atZone(pl.clip.a, L);
  const cb = b - atZone(pl.clip.b, L);
  const w = zoneWeights(L);
  let [t0, t1, t2] = [0, 0, 0];
  for (let z = 0; z < 3; z++) {
    const m = pl.maps[z] as Sym;
    const wz = w[z] as number;
    t0 += wz * m[0];
    t1 += wz * m[1];
    t2 += wz * m[2];
  }
  const x = t0 * ca + t1 * cb;
  const y = t1 * ca + t2 * cb;
  return [L2, atZone(pl.ref.a, L2) + x, atZone(pl.ref.b, L2) + y];
}

/** How skin-like a colour as read is, 0 to 1: `isSkin`'s box with soft edges, about the clip's neutral line. */
function skinness(pl: Plan, [L, a, b]: V3): number {
  const [, C, h] = toLch([L, a - atZone(pl.clip.a, L), b - atZone(pl.clip.b, L)]);
  const ramp = (v: number, lo: number, hi: number, soft: number) =>
    Math.min(1, Math.max(0, (v - lo + soft) / soft), Math.max(0, (hi + soft - v) / soft));
  return (
    ramp(L, 0.35, 0.92, 0.05) *
    ramp(C, 0.02, 0.16, 0.01) *
    Math.min(1, Math.max(0, (25 - Math.abs(hueDelta(SKIN_HUE, h))) / 5))
  );
}

/**
 * Holds skin: the hue `out` gives skin colour `input` may end at most
 * `skinLock` degrees from where it was, moved by the reference's skin offset.
 */
export function holdSkin(pl: Plan, input: V3, out: V3): V3 {
  const s = skinness(pl, input);
  if (!s) return out;
  const target = toLch(input)[2] + pl.skinShift;
  const [L, C, h] = toLch(out);
  const d = hueDelta(target, h);
  if (Math.abs(d) <= pl.skinLock) return out;
  const want = target + Math.sign(d) * pl.skinLock;
  const t = ((h + s * hueDelta(h, want)) * Math.PI) / 180;
  return [L, C * Math.cos(t), C * Math.sin(t)];
}

const allOf = (p: Pixels) => Array.from({ length: p.n }, (_, i) => i);
const Ls = (p: Pixels) => Float64Array.from({ length: p.n }, (_, i) => p.lab[i * 3] as number);

/** The plan that moves `clip`'s colour toward `ref`'s look (§4.3 and §4.4). */
export function plan(ref: Pixels, clip: Pixels, o: MatchOptions): Plan {
  const k = shrinkK(o.contentTolerance);
  const shots = byShot(ref).map((idx) => cues(ref, idx));
  const mine = cues(clip, allOf(clip));
  const weights = shots.map((s) => s.count);
  // Each cue's value is the whole reference's, its confidence how far the
  // shots stray from it. The shots' median was the first try: on a film's
  // shots graded alike it still moved the clip away from the reference,
  // since each shot's own content leaves its mark on a single shot's cues.
  const whole = shots.length > 1 ? cues(ref, allOf(ref)) : (shots[0] as Cues);
  const each = (f: (s: Cues) => number[]) => agree(shots.map(f), weights, k, f(whole));
  const confidence: Record<string, number> = {};

  const blacks = each((s) => [s.black - mine.black]);
  const whites = each((s) => [s.white - mine.white]);
  const contrast = each((s) => [s.contrast - mine.contrast]);
  const level = each((s) => [s.median - mine.median]);
  Object.assign(confidence, {
    blacks: blacks.confidence,
    whites: whites.confidence,
    contrast: contrast.confidence,
  });
  const raw = specify(clip, ref);
  const shape = (blacks.confidence + whites.confidence + contrast.confidence) / 3;
  const lift = tone(raw, mine.median) - mine.median;
  const curve = raw.map((v, j) => {
    const x = j / GRID;
    return r9(x + level.confidence * lift + shape * (v - x - lift));
  });

  const shift: Neutral = { a: [0, 0, 0], b: [0, 0, 0] };
  (["shadowTint", "midTint", "highlightTint"] as const).forEach((name, z) => {
    const t = each((s) => [
      (s.neutral.a[z] as number) - (mine.neutral.a[z] as number),
      (s.neutral.b[z] as number) - (mine.neutral.b[z] as number),
    ]);
    shift.a[z] = t.value[0] as number;
    shift.b[z] = t.value[1] as number;
    confidence[name] = t.confidence;
  });
  const refN: Neutral = {
    a: mine.neutral.a.map((v, z) => r9(v + (shift.a[z] as number))) as V3,
    b: mine.neutral.b.map((v, z) => r9(v + (shift.b[z] as number))) as V3,
  };

  const trace = (m: Sym) => m[0] + m[2];
  const sat = each((s) => [
    Math.log(
      Math.sqrt(
        (s.moments.reduce((a, m) => a + trace(m), 0) + 1e-9) /
          (mine.moments.reduce((a, m) => a + trace(m), 0) + 1e-9),
      ),
    ),
  ]);
  // Chroma is read from unclipped pixels only. When most of either picture
  // is clipped (colour bars: every colour at the gamut's edge) what's left
  // is a biased few, so under 50% unclipped the chroma cues fade, gone at 25%.
  const unclipped = (p: Pixels) => 1 - p.clipped.reduce((a, v) => a + v, 0) / (p.n || 1);
  const readable = Math.min(
    1,
    Math.max(0, (Math.min(unclipped(ref), unclipped(clip)) - 0.25) / 0.25),
  );
  confidence.saturation = r9(sat.confidence * readable);
  const maps = mine.moments.map((m, z) => {
    const T = mongeKantorovich(m, whole.moments[z] as Sym);
    const c = confidence.saturation as number;
    return [1 + c * (T[0] - 1), c * T[1], 1 + c * (T[2] - 1)].map(r9) as Sym;
  }) as [Sym, Sym, Sym];

  const pl: Plan = {
    tone: curve,
    clip: mine.neutral,
    ref: refN,
    maps,
    skinShift: 0,
    skinLock: o.skinLock,
    confidence,
  };
  // How much the shots agree on each hue's chroma: a confidence only. Setting
  // each sector's chroma to the reference's made the match worse on every
  // test grade (content, not grade, decides most of a hue's chroma), and the
  // editable fit's hue curves take what the transport leaves.
  let hues = 0;
  let used = 0;
  mine.sectors.forEach((c, j) => {
    const have = shots.filter((s) => Number.isFinite(s.sectors[j]) && Number.isFinite(c));
    if (!have.length) return;
    const t = agree(
      have.map((s) => [Math.log((s.sectors[j] as number) / c)]),
      have.map((s) => s.count),
      k,
    );
    hues += t.confidence;
    used++;
  });
  confidence.hues = r9(used ? hues / used : 0);

  const skins = shots.filter((s) => s.skin !== undefined);
  if (skins.length && mine.skin !== undefined) {
    const t = agree(
      skins.map((s) => [hueDelta(mine.skin as number, s.skin as number)]),
      skins.map((s) => s.count),
      k,
    );
    pl.skinShift = t.value[0] as number;
    confidence.skin = t.confidence;
  } else confidence.skin = 0;
  return pl;
}
