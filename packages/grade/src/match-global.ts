/**
 * The reference match's first step (#574), ported from color-grade-ai's
 * `match_grade.py` (MIT): a few global numbers moved toward the reference's
 * in auto-balance's closed loop (`fitStages`). The black point, the median
 * through a gamma, the white balance (channel means on the pixels that
 * carry the light), colourfulness and skin's hue are each tried at 0.1 to
 * 1.5 times their fit. A try is kept only if the distance to the reference
 * falls, the clip's dark gradients don't band and its vivid colours don't
 * go grey. Tone isn't matched when one picture reads as log and the other
 * as Rec.709 (`footage.ts`): those differ by a conversion, not a grade.
 */
import { gradePixel } from "./bake.ts";
import { type Fit, fitStages, gradeAll, skinBump, some } from "./balance.ts";
import { type BalanceRead, readBalance, SKIN_FULL } from "./balance-read.ts";
import { hueDelta, luma, SKIN_MIN } from "./colour.ts";
import { type Footage, footage, footageStats } from "./footage.ts";
import {
  GRADE_DEFAULTS,
  GRADE_RANGES,
  type Grade,
  type GradeNumber,
  type Samples,
} from "./index.ts";
import type { V3 } from "./inputs.ts";
import {
  type Read,
  type RegionRead,
  readRegions,
  regionDistance,
  regionsOf,
  skinGap,
  WHEEL_KEYS,
  wheels,
} from "./match-region.ts";
import { banding, chromaLost, compare } from "./metrics.ts";

/** Most starved levels a grade may leave in the clip's dark gradients (`banding`): about a slope of 1.25. */
export const BANDING_MAX = 0.2;

/** Most of the clip's vivid colour a match may grey (`chromaLost`). */
export const LOST_MAX = 0.05;

/**
 * Most the black point may lift: about match_grade.py's black target. A
 * reference's 5th percentile is high when a frame has few true blacks, and
 * lifting a dark clip to it turns the backdrop to haze.
 */
export const LIFT_MAX = 0.02;

/**
 * match_grade.py's distance: channel means count most (2 each), then the
 * median (1.2), the 5th and 95th luma percentiles (0.8), their spread (0.6)
 * and colourfulness (0.02 on its 0-255 scale, 5.1 on our 0-1). Skin's hue
 * counts once both have skin, ramping to full at `SKIN_FULL`.
 */
export function distance(ref: BalanceRead, cur: BalanceRead): number {
  let d = 0;
  // The means count the cast, at the reference's level: the median and
  // percentiles below count the level, and a dark clip's means are all
  // under the reference's, so a gain that fixes its cast would read as worse.
  const level = (m: V3) => Math.max(1e-6, (m[0] + m[1] + m[2]) / 3);
  const scale = level(ref.means) / level(cur.means);
  for (let k = 0; k < 3; k++)
    d += 2 * Math.abs((ref.means[k] as number) - (cur.means[k] as number) * scale);
  d += 1.2 * Math.abs(ref.median - cur.median);
  d += 0.8 * (Math.abs(ref.shadow - cur.shadow) + Math.abs(ref.highlight - cur.highlight));
  d += 0.6 * Math.abs(ref.highlight - ref.shadow - (cur.highlight - cur.shadow));
  d += 5.1 * Math.abs(ref.colourfulness - cur.colourfulness);
  if (ref.skin && cur.skin) {
    const ramp = Math.min(1, Math.min(ref.skin.share, cur.skin.share) / SKIN_FULL);
    d += ((0.5 * Math.abs(hueDelta(ref.skin.hue, cur.skin.hue))) / 30) * ramp;
  }
  return d;
}

const clampTo = (k: GradeNumber, v: number) =>
  Math.min(GRADE_RANGES[k].max, Math.max(GRADE_RANGES[k].min, v));
const r4 = (v: number) => Number(v.toFixed(4));

/** The stages toward `ref`, in a colourist's order; `true` marks one that moves tone. */
function stages(
  ref: BalanceRead,
  regions: RegionRead,
  darkShare: number,
): [string, Fit<Read>, boolean][] {
  /** Red and blue gains that bring the channel means onto the reference's, against green. */
  const whiteBalance: Fit = (cur, now) => {
    const ratio = (k: number) => (ref.means[k] as number) / Math.max(1e-6, cur.means[k] as number);
    const [gr, gb] = [ratio(0) / ratio(1), ratio(2) / ratio(1)];
    if (Math.max(Math.abs(gr - 1), Math.abs(gb - 1)) < 0.005) return;
    return (s) => ({
      gainR: r4(clampTo("gainR", (now.gainR ?? 1) * (1 + (gr - 1) * s))),
      gainB: r4(clampTo("gainB", (now.gainB ?? 1) * (1 + (gb - 1) * s))),
    });
  };
  /** The median onto the reference's through a gamma, which keeps black and white. */
  const median: Fit = (cur, now) => {
    const ok = (v: number) => v > 0.01 && v < 0.99;
    if (!(ok(cur.median) && ok(ref.median)) || Math.abs(ref.median - cur.median) < 0.01) return;
    const gamma = Math.log(cur.median) / Math.log(ref.median);
    return (s) => ({ gammaM: r4(clampTo("gammaM", (now.gammaM ?? 1) * (1 + (gamma - 1) * s))) });
  };
  /**
   * The 5th percentile toward the reference's with `liftM`, which keeps
   * white. Down freely; up by a third of the gap, at most `LIFT_MAX`, and
   * not at all when dark pixels are most of the clip.
   */
  const black: Fit = (cur, now) => {
    if (Math.abs(ref.shadow - cur.shadow) < 0.01) return;
    const gap = (ref.shadow - cur.shadow) / (1 - cur.shadow);
    if (gap > 0 && darkShare > 0.5) return;
    const lift = gap > 0 ? Math.min(LIFT_MAX, gap / 3) : gap;
    const most = gap > 0 ? LIFT_MAX : Number.POSITIVE_INFINITY;
    return (s) => ({
      liftM: r4(clampTo("liftM", (now.liftM ?? 0) + Math.min(most, lift * s))),
    });
  };
  /** Colourfulness onto the reference's: no band here, the reference is the target. */
  const saturation: Fit = (cur, now) => {
    if (cur.colourfulness < 1e-6) return;
    const boost = ref.colourfulness / cur.colourfulness;
    if (Math.abs(boost - 1) < 0.02) return;
    return (s) => ({
      saturation: r4(clampTo("saturation", (now.saturation ?? 1) * (1 + (boost - 1) * s))),
    });
  };
  const skin: Fit = (cur) =>
    ref.skin && cur.skin ? skinBump(cur.skin.hue, ref.skin.hue) : undefined;
  return [
    ["black point", black, true],
    ["median", median, true],
    ["white balance", whiteBalance, false],
    ["colourfulness", saturation, true],
    ["zone colour", wheels(regions), true],
    ["skin", skin, false],
  ];
}

const codes = (sample: V3[], f: (c: V3) => V3) =>
  sample.map((c) => Math.round(16 + 219 * Math.min(1, Math.max(0, luma(f(c))))));

/** Most pixels banding is read on: enough for 100 a level over all 219 of video's steps. */
const BAND_PIXELS = 40000;

/**
 * The pixels banding is read on (`bandsUnder`), their luma put back on 8-bit
 * video's 219 steps, as the source stored it: a grade that stretches them
 * leaves gaps between the codes they land on. The dark ones (luma under
 * 0.3), where a stretch shows first, or all of them when the dark ones
 * are too few to count their levels, as in a bright talking head.
 */
export function bandSample(px: ArrayLike<number>): V3[] {
  const all: V3[] = [];
  const dark: V3[] = [];
  for (let i = 0; i < px.length; i += 3) {
    const c = [px[i], px[i + 1], px[i + 2]] as V3;
    const y = luma(c);
    const step = Math.round(y * 219) / 219 - y;
    const snapped = c.map((v) => v + step) as V3;
    all.push(snapped);
    if (y < 0.3) dark.push(snapped);
  }
  const spread = (use: V3[]) => {
    const step = Math.max(1, use.length / BAND_PIXELS);
    return Array.from(
      { length: Math.floor(use.length / step) },
      (_, k) => use[Math.floor(k * step)] as V3,
    );
  };
  const darkOnes = spread(dark);
  return Number.isNaN(banding(codes(darkOnes, (c) => c))) ? spread(all) : darkOnes;
}

/**
 * `banding` of `sample` through `f`, read as 8-bit video luma codes. Where
 * `banding` can't tell (too few levels or pixels) the answer is explicit:
 * 0 when the sample itself has no gradient to band (flat colours, as in
 * colour bars), 1 when it has one and the grade flattened it.
 */
export function bandsUnder(sample: V3[], f: (c: V3) => V3): number {
  const b = banding(codes(sample, f));
  if (!Number.isNaN(b)) return b;
  return Number.isNaN(banding(codes(sample, (c) => c))) ? 0 : 1;
}

/** The share of `px` that is dark (luma under 0.1). */
function darkShare(px: Float64Array): number {
  let dark = 0;
  for (let i = 0; i < px.length; i += 3)
    if (luma([px[i], px[i + 1], px[i + 2]] as V3) < 0.1) dark++;
  return dark / Math.max(1, px.length / 3);
}

export type GlobalMatch = {
  settings: Partial<Grade>;
  /** Whether tone was matched: not when one reads as log and the other as Rec.709. */
  tone: boolean;
  footage: { reference: Footage; clip: Footage };
  notes: string[];
};

/** Settings that move `clip` (as read through its correction) toward `reference`'s global numbers. */
export function globalMatch(reference: Samples, clip: Samples): GlobalMatch {
  const px = some(clip);
  const refPx = some(reference);
  // Skin is the pixels that were skin as read, followed through each try.
  const withRegions = (b: BalanceRead, regions: RegionRead): Read => {
    const s = regions.skin;
    const skin = s && s.share >= SKIN_MIN ? { share: s.share, hue: s.hue } : undefined;
    return { ...b, skin, regions };
  };
  const clipRegions = regionsOf(px);
  const regions = readRegions(refPx, regionsOf(refPx));
  const target = withRegions(readBalance(refPx), regions);
  const read = (rgb: Float64Array) => withRegions(readBalance(rgb), readRegions(rgb, clipRegions));
  const ft = { reference: footage(footageStats(reference)), clip: footage(footageStats(clip)) };
  const kinds = [ft.reference.kind, ft.clip.kind];
  // Log against Rec.709 is a missing conversion, not a grade. Ambiguous is
  // matched as it reads: the clip's `input` already says what it is.
  const tone = !(kinds.includes("log") && kinds.includes("display"));
  const which = ft.reference.kind === "log" ? "reference" : "clip";
  const notes = tone
    ? kinds.includes("ambiguous")
      ? [
          `The ${ft.clip.kind === "ambiguous" ? "clip" : "reference"} could be log or a very flat Rec.709; it was matched as it reads. If it's log, set its \`input\` and match again.`,
        ]
      : []
    : [
        `Tone not matched: the ${which} reads as log and the other as Rec.709, and those differ by a conversion, not a grade. Set the ${which === "clip" ? "clip's `input` to its camera's log" : "reference to a Rec.709 picture"} and match again. Only the white balance and skin were matched.`,
      ];
  // On all the clip's pixels given, as the residual check reads them, not the fit's fewer.
  const dark = bandSample(clip.rgb);
  const limit = Math.max(BANDING_MAX, bandsUnder(dark, (c) => c) + 0.05);
  const lost = (g: Partial<Grade>) => chromaLost(px, gradeAll(px, { ...GRADE_DEFAULTS, ...g }));
  // Each try must not band. Greying is judged on the whole chain, since a
  // later stage (colourfulness) can give back what an earlier one (a warmer
  // white balance on a blue suit) took; only if the chain greys is each try held to it.
  const fit = (strict: boolean, withWheels: boolean) =>
    fitStages(
      (g) => gradeAll(px, { ...GRADE_DEFAULTS, ...g }),
      stages(target, regions, darkShare(px))
        .filter(([name, , moves]) => (tone || !moves) && (withWheels || name !== "zone colour"))
        .map(([, f]) => f),
      read,
      (r) => distance(target, r) + regionDistance(regions, r.regions),
      (g) => {
        const full = { ...GRADE_DEFAULTS, ...g };
        if (bandsUnder(dark, (c) => gradePixel(c, full)) > limit) return false;
        return !strict || lost(g) <= LOST_MAX;
      },
    );
  const best = (withWheels: boolean) => {
    const loose = fit(false, withWheels);
    return lost(loose) > LOST_MAX ? fit(true, withWheels) : loose;
  };
  let settings = best(true);
  const sw = (g: Partial<Grade>) => {
    const rgb = gradeAll(px, { ...GRADE_DEFAULTS, ...g });
    return compare(
      { rgb: Float32Array.from(rgb), width: rgb.length / 3, height: 1, shots: [0] },
      reference,
    ).sw;
  };
  const skinOff = (g: Partial<Grade>) =>
    skinGap(regions, readRegions(gradeAll(px, { ...GRADE_DEFAULTS, ...g }), clipRegions));
  // The wheels tint every pixel, so they're kept only if the whole picture
  // lands closer with them and the face doesn't land further: on flat
  // colours (bars) a wheel that warms the greys also greys the blue, and on
  // a talking head one that warms the backdrop turns the face orange. The
  // grade without them is fitted again, so skin's curves are fitted to it.
  if (WHEEL_KEYS.some((k) => k in settings)) {
    const global = best(false);
    if (sw(settings) < sw(global) - 1e-6 && skinOff(settings) <= skinOff(global) + 1e-6)
      notes.push(
        "The background's shadows, midtones and highlights were matched apart too, with the colour wheels.",
      );
    else {
      settings = global;
      notes.push(
        "The colour wheels were left out: they brought the clip no closer than the global match, or moved its skin further from the reference's.",
      );
    }
  }
  return { settings, tone, footage: ft, notes };
}
