/**
 * Auto-balance (#575): grade settings that correct a clip with no
 * reference, fitted in a closed loop, ported from color-grade-ai's
 * `solve_grade.py` (MIT). Each stage fits its settings from a measurement
 * (`balance-read.ts`), then tries them at 0.1 to 1.5 times that through
 * `gradePixel` itself and keeps the strength that lowers the total error
 * most, or none. The settings are ones a person can edit in the colour
 * tab, not a LUT. Exposure, saturation and the black point are held back
 * unless the picture reads as Rec.709 (`footage.ts`): their targets
 * describe a graded picture, not log.
 */
import { gradePixel } from "./bake.ts";
import {
  BAND,
  type BalanceErrors,
  type BalanceRead,
  BLACK,
  balanceErrors,
  MEDIAN,
  readBalance,
} from "./balance-read.ts";
import { hueDelta, SKIN_HUE } from "./colour.ts";
import { type Footage, footage, footageStats } from "./footage.ts";
import {
  GRADE_DEFAULTS,
  GRADE_RANGES,
  type Grade,
  type GradeNumber,
  type Samples,
} from "./index.ts";
import type { V3 } from "./inputs.ts";

/** The settings balance sets. */
export type Balance = Partial<
  Pick<
    Grade,
    "temperature" | "tint" | "gainR" | "gainB" | "exposure" | "hueHue" | "saturation" | "liftM"
  >
>;

export type BalanceResult = {
  /** The fitted settings; put them over the clip's grade. */
  settings: Balance;
  footage: Footage;
  /** The stages held back because the picture isn't plainly Rec.709. */
  skipped: string[];
  before: BalanceErrors;
  after: BalanceErrors;
};

/** Most pixels the loop grades per try. */
const MOST = 16384;
const SCALES = Array.from({ length: 15 }, (_, i) => (i + 1) / 10);

const clampTo = (k: GradeNumber, v: number) =>
  Math.min(GRADE_RANGES[k].max, Math.max(GRADE_RANGES[k].min, v));
const round = (v: number, digits: number) => Number(v.toFixed(digits));

/** A stage: from the picture as it is now (`R`, as read) and the settings so far, the settings at strength `s`, or nothing to do. */
export type Fit<R = BalanceRead> = (
  r: R,
  now: Partial<Grade>,
) => ((s: number) => Partial<Grade>) | undefined;

/**
 * The cast, as temperature and tint in linear light: a display gain `g` is
 * `g^2.4` in light, temperature 100 doubles red against blue, tint 100
 * halves green. What's past ±100 goes on `gainR` and `gainB`.
 */
const whiteBalance: Fit = ({ gains: [gr, gb] }) => {
  if (Math.max(Math.abs(gr - 1), Math.abs(gb - 1)) < 0.01) return;
  return (s) => {
    const [lr, lb] = [gr, gb].map((g) => 2.4 * Math.log2(1 + (g - 1) * s)) as [number, number];
    const temperature = round(clampTo("temperature", 100 * (lr - lb)), 1);
    const tint = round(clampTo("tint", 100 * (lr + lb)), 1);
    const [k, m] = [temperature / 100, tint / 100];
    const rest = (want: number, got: number) =>
      round(clampTo("gainR", 2 ** ((want - got) / 2.4)), 3);
    return { temperature, tint, gainR: rest(lr, 0.5 * (k + m)), gainB: rest(lb, 0.5 * (m - k)) };
  };
};

/** Median luma to 0.45 with `exposure`: in light, (0.45 / median)^2.4. */
const exposure: Fit = ({ median }, now) => {
  if (!(median > 0.01 && median < 0.99) || Math.abs(median - MEDIAN) < 0.015) return;
  const stops = 2.4 * Math.log2(MEDIAN / median);
  return (s) => ({ exposure: round(clampTo("exposure", (now.exposure ?? 0) + stops * s), 3) });
};

/** A hue curve bump 30° either side of skin's `hue` that turns it to `target`, when it's more than 3° off. */
export function skinBump(hue: number, target: number): ((s: number) => Partial<Grade>) | undefined {
  const d = hueDelta(target, hue);
  if (Math.abs(d) <= 3) return;
  return (s) => {
    const points: [number, number][] = [
      [(hue + 330) % 360, 0.5],
      [hue, 0.5 - (d * s) / 120],
      [(hue + 30) % 360, 0.5],
    ];
    points.sort((a, b) => a[0] - b[0]);
    return { hueHue: points.map(([h, y]) => `${round(h / 360, 4)}/${round(y, 4)}`).join(" ") };
  };
}

/** Skin's hue to the skin-tone line. */
const skin: Fit = ({ skin }) => (skin ? skinBump(skin.hue, SKIN_HUE) : undefined);

/** Saturation to the nearest edge of the plausible band, only when it's outside it. */
const saturation: Fit = ({ colourfulness: m }, now) => {
  const [lo, hi] = BAND;
  if ((m >= lo && m <= hi) || m < 1e-6) return;
  const boost = (m < lo ? lo : hi) / m;
  const at = now.saturation ?? 1;
  return (s) => ({ saturation: round(clampTo("saturation", at * (1 + (boost - 1) * s)), 3) });
};

/** The 1st percentile down to 0.02 with a negative `liftM`, which keeps white. */
const blackPoint: Fit = ({ black }) => {
  if (black <= BLACK + 0.01) return;
  return (s) => ({ liftM: round(clampTo("liftM", (s * (BLACK - black)) / (1 - black)), 3) });
};

/**
 * In a colourist's order: white balance, the black point, exposure, skin,
 * saturation. `true` marks a tone stage. color-grade-ai sets the black point
 * last; first, milky blacks lose 76% of their error here, not 64%.
 */
const STAGES: [string, Fit, boolean][] = [
  ["white balance", whiteBalance, false],
  ["black point", blackPoint, true],
  ["exposure", exposure, true],
  ["skin", skin, false],
  ["saturation", saturation, true],
];

/** At most `most` of `s`'s pixels, spread evenly. */
export function some(s: Samples, most = MOST): Float64Array {
  const total = Math.floor(s.rgb.length / 3);
  const n = Math.min(total, most);
  const out = new Float64Array(n * 3);
  for (let k = 0; k < n; k++) {
    const i = Math.floor(((k + 0.5) * total) / n) * 3;
    out.set([s.rgb[i] as number, s.rgb[i + 1] as number, s.rgb[i + 2] as number], k * 3);
  }
  return out;
}

/** `px` (display RGB, three numbers a pixel) through `g`. */
export function gradeAll(px: Float64Array, g: Grade): Float64Array {
  const out = new Float64Array(px.length);
  for (let i = 0; i < px.length; i += 3)
    out.set(gradePixel([px[i], px[i + 1], px[i + 2]] as V3, g), i);
  return out;
}

/**
 * The closed loop: each stage in turn fits its settings to the picture the
 * ones before left, tries them at 0.1 to 1.5 times that through `graded`,
 * and keeps the strength that lowers `error` most, or none; `ok` can refuse
 * a candidate (the match refuses one that bands). The greedy search can drop
 * a step that would have helped a later one, so the chain at face value
 * (every stage at 1) is tried too, and whichever measures lower wins.
 */
export function fitStages<R>(
  graded: (g: Partial<Grade>) => Float64Array,
  stages: Fit<R>[],
  read: (rgb: Float64Array) => R,
  error: (r: R) => number,
  ok: (g: Partial<Grade>) => boolean = () => true,
): Partial<Grade> {
  const errorOf = (b: Partial<Grade>) => error(read(graded(b)));
  const chain = (search: boolean): Partial<Grade> => {
    let now: Partial<Grade> = {};
    let best = errorOf({});
    for (const fit of stages) {
      const at = fit(read(graded(now)), now);
      if (!at) continue;
      if (!search) {
        if (ok({ ...now, ...at(1) })) now = { ...now, ...at(1) };
        continue;
      }
      for (const k of SCALES) {
        const tryIt = { ...now, ...at(k) };
        const e = errorOf(tryIt);
        if (e < best - 1e-6 && ok(tryIt)) [best, now] = [e, tryIt];
      }
    }
    return now;
  };
  const [searched, plain] = [chain(true), chain(false)];
  return errorOf(plain) < errorOf(searched) - 1e-9 ? plain : searched;
}

/**
 * Settings that balance `s`: its frames as they are, ungraded. `input` is
 * the clip's log input, if it has one; the fit is measured through it.
 */
export function balance(s: Samples, input: Grade["input"] = "rec709"): BalanceResult {
  const px = some(s);
  const graded = (b: Partial<Grade>) => gradeAll(px, { ...GRADE_DEFAULTS, input, ...b });
  const start = graded({});
  const ft = footage(
    footageStats({ rgb: Float32Array.from(start), width: px.length / 3, height: 1, shots: [0] }),
  );
  const stages = STAGES.filter(([, , tone]) => ft.kind === "display" || !tone);
  const chosen = fitStages(
    graded,
    stages.map(([, fit]) => fit),
    readBalance,
    (r) => balanceErrors(r).total,
  );
  const settings = Object.fromEntries(
    Object.entries(chosen).filter(([k, v]) => v !== GRADE_DEFAULTS[k as keyof Grade]),
  ) as Balance;
  return {
    settings,
    footage: ft,
    skipped: STAGES.filter((st) => !stages.includes(st)).map(([name]) => name),
    before: balanceErrors(readBalance(start)),
    after: balanceErrors(readBalance(graded(settings))),
  };
}
