/**
 * The reference match (#561, #574, docs/COLOUR_MATCH.md): a reference's
 * frames and a clip's frames to a grade. First a few global numbers in a
 * closed loop (`match-global.ts`). Then, on what that leaves, the
 * distribution transfer: estimate the reference's grade apart from its
 * content (`estimate.ts`), move the clip's colours in closed form
 * (`transfer.ts`), refine on the palettes when that helps
 * (`match-refine.ts`) and fit a smooth 33³ LUT to the moved colours
 * (`lattice.ts`), kept at the strength that brings the clip closest
 * without banding it or losing its vivid colour, or not at all. In
 * `editable` mode the whole match is read back as settings and a residual
 * LUT (`fit.ts`).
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
import { BANDING_MAX, bandSample, bandsUnder, globalMatch, LOST_MAX } from "./match-global.ts";
import { refine } from "./match-refine.ts";
import { spared, sparedAll } from "./match-region.ts";
import { chromaLost, compare } from "./metrics.ts";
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

/** `rgb` (display, three numbers a pixel) as one-row `Samples`. */
const asSamples = (rgb: Float64Array): Samples => ({
  rgb: Float32Array.from(rgb),
  width: rgb.length / 3,
  height: 1,
  shots: [0],
});

/** Each colour (display RGB) with skin held against the clip's colour as read. */
function held(pl: Plan, clip: Pixels, out: Float64Array): Float64Array {
  const ys = new Float64Array(clip.n * 3);
  for (let i = 0; i < clip.n; i++)
    ys.set(
      oklabToDisplay(holdSkin(pl, colour(clip.lab, i), displayToOklab(colour(out, i)))).map(r9),
      i * 3,
    );
  return ys;
}

/**
 * The distribution transfer as a 33³ LUT: the closed form, refined on the
 * palettes when that brings the two closer, fitted by lattice regression
 * with the closed form where the clip has no colours. A fit that still
 * folds after the regression's refits falls back a step: without the
 * refinement (its moves can disagree between nearby clusters), then to the
 * closed form alone sampled on the lattice (no skin hold), whichever folds
 * least.
 */
function transferLut(pl: Plan, ref: Pixels, clip: Pixels, o: MatchOptions) {
  const moved = new Float64Array(clip.n * 3);
  for (let i = 0; i < clip.n; i++) moved.set(transfer(pl, colour(clip.lab, i)), i * 3);
  const shown = (lab: Float64Array) => {
    const out = new Float64Array(lab.length);
    for (let i = 0; i < clip.n; i++) out.set(oklabToDisplay(colour(lab, i)), i * 3);
    return out;
  };
  const prior = (x: V3) => oklabToDisplay(transfer(pl, displayToOklab(x)));
  const better = refine(moved, clip.w, ref.lab, ref.w, o.contentTolerance);
  // One try for the refinement: one that folds is dropped rather than smoothed.
  let fit = regress(
    clip.rgb,
    held(pl, clip, shown(better ?? moved)),
    clip.w,
    prior,
    o.smoothness,
    better ? 0 : 3,
  );
  if (better && fit.checks.folds)
    fit = regress(clip.rgb, held(pl, clip, shown(moved)), clip.w, prior, o.smoothness);
  if (fit.checks.folds) {
    const free = lattice(33, prior);
    const checks = check(free);
    if (checks.folds < fit.checks.folds)
      fit = {
        checks,
        lut: { size: 33, data: free.data.map((v) => r9(Math.min(1, Math.max(0, v)))) },
      };
  }
  return fit;
}

/** How much of the distribution transfer is tried over the global match. */
const RESIDUAL = [1, 0.75, 0.5, 0.25];

/** Why each strength failed, said once when it's the same reason at all of them. */
function said(why: string[]): string {
  const tails = why.map((w) => w.slice(w.indexOf(" it ")));
  return why.length === RESIDUAL.length && tails.every((t) => t === tails[0])
    ? `at every strength from ${pct(RESIDUAL[0] ?? 1)} to ${pct(RESIDUAL.at(-1) ?? 1)}${tails[0]}`
    : why.join(", ");
}
const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * The match as a 33³ LUT. First the global match (`globalMatch`). Then the
 * distribution transfer, mixed over it at the strength in `RESIDUAL` that
 * brings the clip closest to the reference, refused at any strength that
 * bands the clip's dark gradients past `BANDING_MAX` or loses over 5% more
 * of its vivid colour than the global match does; at full strength it's the
 * transfer alone. Tone isn't matched across log and Rec.709. Skin is held
 * against the clip as read, so `skinLock` counts the global match's moves.
 */
function fitMatch(reference: Samples, ref: Pixels, clip: Pixels, o: MatchOptions) {
  const gm = globalMatch(reference, asSamples(clip.rgb));
  const g = { ...GRADE_DEFAULTS, ...gm.settings } as Grade;
  const global = spared(g);
  const graded = sparedAll(clip.rgb, g);
  const pl = plan(ref, clip, o);
  const notes = [...gm.notes];
  let kept = 0;
  let res: ReturnType<typeof transferLut> | undefined;
  const blend = (t: number, lut: Lut) => (c: V3) => {
    const a = global(c);
    const b = at(lut, c);
    return a.map((v, i) => v + t * ((b[i] as number) - v)) as V3;
  };
  if (gm.tone) {
    res = transferLut(pl, ref, clip, o);
    const full = res.lut;
    const want = new Float64Array(clip.n * 3);
    for (let i = 0; i < clip.n; i++) want.set(at(full, colour(clip.rgb, i)), i * 3);
    const dark = bandSample(clip.rgb);
    const bandLimit = Math.max(BANDING_MAX, bandsUnder(dark, global) + 0.05);
    const lostLimit = chromaLost(clip.rgb, graded) + LOST_MAX;
    const best = compare(asSamples(graded), reference).sw;
    const why: string[] = [];
    for (const t of RESIDUAL) {
      const rgb = graded.map((v, i) => v + t * ((want[i] as number) - v));
      const sw = compare(asSamples(rgb), reference).sw;
      const [bands, lost] = [bandsUnder(dark, blend(t, full)), chromaLost(clip.rgb, rgb)];
      if (sw >= best - 1e-6) why.push(`at ${pct(t)} it wasn't closer`);
      else if (bands > bandLimit) why.push(`at ${pct(t)} it banded the dark gradients`);
      else if (lost > lostLimit) why.push(`at ${pct(t)} it lost ${pct(lost)} of the vivid colour`);
      else {
        kept = t;
        break;
      }
    }
    notes.push(
      kept
        ? `The colour transfer is mixed in at ${pct(kept)} over the global match.`
        : `The colour transfer is left out and only the global match kept: ${said(why)}.`,
    );
  }
  if (res && kept === 1) return { ...res, confidence: pl.confidence, notes };
  const f = res && kept ? blend(kept, res.lut) : global;
  const lut = lattice(33, (c) =>
    oklabToDisplay(holdSkin(pl, displayToOklab(c), displayToOklab(f(c)))),
  );
  return { lut, checks: check(lut), confidence: res ? pl.confidence : {}, notes };
}

/** Everything a match fits that its strength doesn't change. */
type Fitted = Pick<MatchResult, "checks" | "confidence" | "notes" | "residual" | "before"> & {
  settings: Partial<Grade>;
  lut?: Lut;
};

/**
 * The last few fits, by their pictures and options without the strength,
 * so matching again at another strength (#617) skips the fit, which is
 * nearly all of a match's time.
 * ponytail: in memory, so an engine restart fits again; four fits are a few MB.
 */
const fits = new Map<string, Fitted>();
const FITS_KEPT = 4;

function fitted(reference: Samples, clip: Samples, o: MatchOptions): Fitted {
  const { strength: _, ...rest } = o;
  const hash = createHash("sha256").update(JSON.stringify(rest));
  for (const s of [reference, clip])
    hash
      .update(JSON.stringify([s.width, s.height, s.shots]))
      .update(new Uint8Array(s.rgb.buffer, s.rgb.byteOffset, s.rgb.byteLength));
  const key = hash.digest("hex");
  const hit = fits.get(key);
  if (hit) {
    fits.delete(key);
    fits.set(key, hit);
    return hit;
  }
  const cl = pixels(clip);
  const { lut: full, checks, confidence, notes } = fitMatch(reference, pixels(reference), cl, o);
  const colours = { rgb: cl.rgb, w: cl.w };
  let settings: Partial<Grade> = {};
  let lut: Lut | undefined = full;
  let residual = spread(
    colours,
    (x) => x,
    (x) => at(full, x),
  );
  if (o.mode === "editable") ({ settings, residual, lut } = editable(full, colours, o.smoothness));
  const out = {
    settings,
    lut,
    residual,
    checks,
    confidence,
    notes,
    before: compare(clip, reference),
  };
  fits.set(key, out);
  if (fits.size > FITS_KEPT) fits.delete(fits.keys().next().value as string);
  return out;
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
  // A copy, so a caller changing what it's given can't change the cached fit. `lut` is only read.
  const { checks, confidence, notes, residual, lut, before, ...fit } = structuredClone(
    fitted(reference, clip, o),
  );
  const settings = scaled(fit.settings, o.strength);
  const cube = lut && cubeText(lut);
  const kept: Partial<Grade> = {
    input: base.input,
    exposure: base.exposure,
    temperature: base.temperature,
    tint: base.tint,
    rolloff: base.rolloff,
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
    notes,
    before,
    after: compare(through(clip, final), reference),
  };
}
