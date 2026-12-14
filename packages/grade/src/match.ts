/**
 * The reference match (#561, docs/COLOUR.md §8): a reference's frames and a
 * clip's frames to a grade. Estimate the reference's grade apart from its
 * content (`estimate.ts`), move the clip's colours in closed form
 * (`transfer.ts`), refine on the palettes when that helps
 * (`match-refine.ts`), fit a smooth 33³ LUT to the moved colours
 * (`lattice.ts`), and in `editable` mode read it back as settings and a
 * residual LUT (`fit.ts`).
 */
import { createHash } from "node:crypto";
import { gradePixel, type Lut } from "./bake.ts";
import { displayToOklab, oklabToDisplay } from "./colour.ts";
import { type Pixels, pixels, r9 } from "./estimate.ts";
import { editable, spread } from "./fit.ts";
import {
  FINISH_KEYS,
  GRADE_DEFAULTS,
  type Grade,
  type GradeCurve,
  type GradeNumber,
  MATCH_DEFAULTS,
  MATCH_MODES,
  MATCH_RANGES,
  type MatchOptions,
  type MatchResult,
  type Samples,
} from "./index.ts";
import type { V3 } from "./inputs.ts";
import { at, check, lattice, regress } from "./lattice.ts";
import { refine } from "./match-refine.ts";
import { compare } from "./metrics.ts";
import { holdSkin, type Plan, plan, transfer } from "./transfer.ts";

/** `o` filled in from the defaults; an error naming any option out of its range. */
function options(o: Partial<MatchOptions>): MatchOptions {
  const out = { ...MATCH_DEFAULTS, ...o };
  if (!MATCH_MODES.includes(out.mode))
    throw new Error(`mode must be one of ${MATCH_MODES.join(", ")}`);
  for (const [k, r] of Object.entries(MATCH_RANGES)) {
    const v = out[k as keyof typeof MATCH_RANGES];
    if (!(typeof v === "number" && v >= r.min && v <= r.max))
      throw new Error(`${k} must be from ${r.min} to ${r.max}`);
  }
  return out;
}

/** A lattice as a `.cube`'s text. */
function cubeText(lut: Lut): string {
  const lines = ['TITLE "mockingbird match"', `LUT_3D_SIZE ${lut.size}`];
  for (let p = 0; p < lut.data.length; p += 3)
    lines.push([0, 1, 2].map((c) => (lut.data[p + c] as number).toFixed(6)).join(" "));
  return `${lines.join("\n")}\n`;
}

const CURVES: GradeCurve[] = ["curve", "curveR", "curveG", "curveB"];
const HUE_CURVES: GradeCurve[] = ["hueHue", "hueSat", "hueLuma", "lumaSat", "satSat"];

/** `settings` scaled toward the identity by `s`: numbers toward their defaults, curves toward straight or flat. */
function scaled(settings: Partial<Grade>, s: number): Partial<Grade> {
  if (s === 1) return settings;
  const out: Record<string, number | string> = {};
  const curve = (text: string, flat: (x: number) => number) =>
    text
      .trim()
      .split(/\s+/)
      .map((p) => {
        const [x, y] = p.split("/").map(Number) as [number, number];
        const v = r9(flat(x) + s * (y - flat(x)));
        return `${x}/${
          Math.min(1, Math.max(0, v))
            .toFixed(4)
            .replace(/\.?0+$/, "") || "0"
        }`;
      })
      .join(" ");
  for (const [k, v] of Object.entries(settings)) {
    if (typeof v === "number")
      out[k] = r9(GRADE_DEFAULTS[k as GradeNumber] + s * (v - GRADE_DEFAULTS[k as GradeNumber]));
    else if (v && CURVES.includes(k as GradeCurve)) out[k] = curve(v, (x) => x);
    else if (v && HUE_CURVES.includes(k as GradeCurve)) out[k] = curve(v, () => 0.5);
    else out[k] = v as string;
  }
  return out as Partial<Grade>;
}

/** Only the settings that aren't the identity. */
const changed = (g: Partial<Grade>) =>
  Object.fromEntries(
    Object.entries(g).filter(([k, v]) => v !== GRADE_DEFAULTS[k as keyof Grade]),
  ) as Partial<Grade>;

const colour = (rgb: ArrayLike<number>, i: number): V3 => [
  rgb[i * 3] as number,
  rgb[i * 3 + 1] as number,
  rgb[i * 3 + 2] as number,
];

/** `s` with every pixel through `f`. */
function through(s: Samples, f: Lut): Samples {
  const rgb = new Float32Array(s.rgb.length);
  for (let i = 0; i < s.rgb.length / 3; i++) rgb.set(at(f, colour(s.rgb, i)), i * 3);
  return { ...s, rgb };
}

/** Each moved clip colour as display RGB, unclipped, skin held. */
function held(pl: Plan, clip: Pixels, moved: Float64Array): Float64Array {
  const ys = new Float64Array(clip.n * 3);
  for (let i = 0; i < clip.n; i++)
    ys.set(oklabToDisplay(holdSkin(pl, colour(clip.lab, i), colour(moved, i))).map(r9), i * 3);
  return ys;
}

/**
 * The match as a 33³ LUT: the closed form, refined on the palettes when that
 * brings the two closer, fitted by lattice regression with the closed form
 * where the clip has no colours. A fit that still folds after the
 * regression's refits falls back a step: without the refinement (its moves
 * can disagree between nearby clusters), then to the closed form alone
 * sampled on the lattice (no skin hold), whichever folds least.
 */
function fitMatch(ref: Pixels, clip: Pixels, o: MatchOptions) {
  const pl = plan(ref, clip, o);
  const moved = new Float64Array(clip.n * 3);
  for (let i = 0; i < clip.n; i++) moved.set(transfer(pl, colour(clip.lab, i)), i * 3);
  const prior = (x: V3) => oklabToDisplay(transfer(pl, displayToOklab(x)));
  const better = refine(moved, clip.w, ref.lab, ref.w, o.contentTolerance);
  // One try for the refinement: one that folds is dropped rather than smoothed.
  let fit = regress(
    clip.rgb,
    held(pl, clip, better ?? moved),
    clip.w,
    prior,
    o.smoothness,
    better ? 0 : 3,
  );
  if (better && fit.checks.folds)
    fit = regress(clip.rgb, held(pl, clip, moved), clip.w, prior, o.smoothness);
  if (fit.checks.folds) {
    const free = lattice(33, prior);
    const checks = check(free);
    if (checks.folds < fit.checks.folds)
      fit = {
        checks,
        lut: { size: 33, data: free.data.map((v) => r9(Math.min(1, Math.max(0, v)))) },
      };
  }
  return { ...fit, confidence: pl.confidence };
}

/**
 * Matches `clip` to `reference`. `clip` is read through `base`'s input,
 * exposure, temperature and tint only (`correction(base)`); the result keeps
 * those and `base`'s finishing, and replaces the other colour settings.
 */
export function matchSamples(
  reference: Samples,
  clip: Samples,
  base: Grade,
  options_: Partial<MatchOptions> = {},
): MatchResult {
  const o = options(options_);
  const ref = pixels(reference);
  const cl = pixels(clip);
  const { lut: full, checks, confidence } = fitMatch(ref, cl, o);
  const colours = { rgb: cl.rgb, w: cl.w };
  let settings: Partial<Grade> = {};
  let lut: Lut | undefined = full;
  let residual = spread(
    colours,
    (x) => x,
    (x) => at(full, x),
  );
  if (o.mode === "editable") ({ settings, residual, lut } = editable(full, colours, o.smoothness));
  settings = scaled(settings, o.strength);
  const cube = lut && cubeText(lut);
  const kept: Partial<Grade> = {
    input: base.input,
    exposure: base.exposure,
    temperature: base.temperature,
    tint: base.tint,
    ...Object.fromEntries(FINISH_KEYS.map((k) => [k, base[k]])),
  };
  const grade = changed({
    ...kept,
    ...settings,
    ...(cube && {
      lut: `match-${createHash("sha256").update(cube).digest("hex").slice(0, 12)}`,
      lutMix: o.strength,
    }),
  });
  // What the render does to the clip as read: the settings, then the match's LUT mixed in.
  const rendered = { ...GRADE_DEFAULTS, ...settings, lutMix: o.strength } as Grade;
  const final = lattice(33, (x) => gradePixel(x, rendered, undefined, lut));
  return {
    grade,
    cube,
    residual,
    confidence,
    checks,
    before: compare(clip, reference),
    after: compare(through(clip, final), reference),
  };
}
