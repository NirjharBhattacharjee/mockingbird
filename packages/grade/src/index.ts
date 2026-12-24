/**
 * The grade contract (docs/COLOUR.md): what a clip's `grade` effect holds,
 * the range of every setting and its default, and `checkGrade`. Types and
 * numbers only, no package imports, so the page (through `packages/wire`),
 * the engine and the agent's tool all agree.
 *
 * A grade is flat: numbers and strings only, so two grades compare setting
 * by setting. Anything left out is the identity: the defaults here. The
 * order it's applied in is fixed (docs/COLOUR.md §2). That's the engine's
 * to build. The colour settings bake into one LUT; the finishing ones
 * (`FINISH_KEYS`) are ffmpeg filters after it.
 */

export * from "./types.ts";

/** The camera's log curve and gamut the footage was shot in. `rec709` does nothing. */
export const GRADE_INPUTS = ["rec709", "slog3", "vlog", "clog3", "logc3", "applelog"] as const;
export type GradeInput = (typeof GRADE_INPUTS)[number];

/** The free looks, `plugin/skills/color-grade/luts/<name>.cube`. `""` is none. */
export const GRADE_LOOKS = ["clean", "punchy", "warm-film", "teal-orange", "faded"] as const;
export type GradeLook = (typeof GRADE_LOOKS)[number];

/** Most points a curve may have. */
export const CURVE_POINTS = 16;

/** A LUT in the user's library (`<home>/luts/<name>.cube`): lower case, digits and dashes. */
export const LUT_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A colour warp, `from>to`, each a colour as 6 hex digits; and the most a grade may have. */
export const WARP = /^#?([0-9a-f]{6})>#?([0-9a-f]{6})$/i;
export const WARPS = 8;

const CHANNELS = ["R", "G", "B", "M"] as const;
const RGB = ["R", "G", "B"] as const;
type Wheel<K extends string> = { [C in (typeof CHANNELS)[number] as `${K}${C}`]: number };
type Trio<K extends string> = { [C in (typeof RGB)[number] as `${K}${C}`]: number };

/** The settings that are words. Curves are up to 16 points `x/y` from 0 to 1, x rising, `""` straight. */
export type GradeTexts = {
  input: GradeInput;
  curve: string;
  curveR: string;
  curveG: string;
  curveB: string;
  /** OkLCh hue (x, 0-1 of the circle, wrapping) against a hue shift; y 0.5 is none. */
  hueHue: string;
  /** Hue against a saturation factor, 2y: y 0.5 leaves it. */
  hueSat: string;
  /** Hue against a lightness shift, weighted by chroma; y 0.5 is none. */
  hueLuma: string;
  /** Oklab L against a saturation factor, 2y. */
  lumaSat: string;
  /** Chroma against a saturation factor, 2y. */
  satSat: string;
  /** Colours to move, up to 8 `from>to` as hex, like `"c48a7e>c58f72"`. */
  warp: string;
  /** A LUT from the user's library by name (`LUT_NAME`), or `""`: imported, or a match's. */
  lut: string;
  /** One of `GRADE_LOOKS`, or `""`. */
  look: GradeLook | "";
  /** Not a colour: the mark `color_grade` leaves on a grade it fitted (`film.ts`), so it knows its own work from a person's. */
  fitted: string;
};

/** The numbers. Each one's range, default and meaning are in `GRADE_RANGES` and `GRADE_ABOUT`. */
type GradeNumbers = {
  exposure: number;
  temperature: number;
  tint: number;
  contrast: number;
  pivot: number;
  saturation: number;
  lookMix: number;
  cdlSat: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  density: number;
  vibrance: number;
  shadowA: number;
  shadowB: number;
  midA: number;
  midB: number;
  highA: number;
  highB: number;
  zoneBalance: number;
  lutMix: number;
} & Wheel<"lift"> &
  Wheel<"gamma"> &
  Wheel<"gain"> &
  Wheel<"offset"> &
  Trio<"cdlSlope"> &
  Trio<"cdlOffset"> &
  Trio<"cdlPower"> & { [K in FinishKey]: number };

/** Every setting of a grade. */
export type Grade = GradeTexts & GradeNumbers;

export type GradeNumber = keyof GradeNumbers;
export type GradeText = keyof GradeTexts;
export type GradeCurve =
  | "curve"
  | "curveR"
  | "curveG"
  | "curveB"
  | "hueHue"
  | "hueSat"
  | "hueLuma"
  | "lumaSat"
  | "satSat";

export type Range = { min: number; max: number; default: number };

const r = (min: number, max: number, d: number): Range => ({ min, max, default: d });
const each = <K extends string>(k: K, cs: readonly string[], range: Range) =>
  Object.fromEntries(cs.map((c) => [`${k}${c}`, range])) as Record<`${K}${string}`, Range>;

/** The finishing settings: spatial, so ffmpeg filters after the LUT, not in it (`finish.ts`). */
export const FINISH_RANGES = {
  grain: r(0, 1, 0),
  grainSize: r(0.5, 4, 1),
  grainColor: r(0, 1, 0.3),
  halation: r(0, 1, 0),
  halationRadius: r(0.001, 0.05, 0.008),
  halationThreshold: r(0.5, 1, 0.85),
  halationHue: r(0, 60, 15),
  bloom: r(0, 1, 0),
  bloomRadius: r(0.005, 0.1, 0.03),
  bloomThreshold: r(0, 1, 0.7),
  vignette: r(-1, 1, 0),
  vignetteSize: r(0, 1, 0.5),
  vignetteFeather: r(0, 1, 0.5),
  vignetteRoundness: r(-1, 1, 0),
  vignetteX: r(0, 1, 0.5),
  vignetteY: r(0, 1, 0.5),
  diffusion: r(0, 1, 0),
  diffusionRadius: r(0.001, 0.05, 0.01),
  sharpen: r(0, 2, 0),
} satisfies Record<string, Range>;
export type FinishKey = keyof typeof FINISH_RANGES;
export const FINISH_KEYS = Object.keys(FINISH_RANGES) as FinishKey[];
export type FinishSettings = Pick<Grade, FinishKey>;
/** The finishing setting whose 0 turns each effect off; the others only shape it. */
export const FINISH_AMOUNTS = [
  "grain",
  "halation",
  "bloom",
  "vignette",
  "diffusion",
  "sharpen",
] as const satisfies readonly FinishKey[];

/** The range and default of every numeric setting. Every default is the identity. */
export const GRADE_RANGES: Record<GradeNumber, Range> = {
  exposure: r(-5, 5, 0),
  temperature: r(-100, 100, 0),
  tint: r(-100, 100, 0),
  ...each("cdlSlope", RGB, r(0, 4, 1)),
  ...each("cdlOffset", RGB, r(-1, 1, 0)),
  ...each("cdlPower", RGB, r(0.1, 4, 1)),
  cdlSat: r(0, 4, 1),
  ...each("lift", CHANNELS, r(-1, 1, 0)),
  ...each("gamma", CHANNELS, r(0.2, 5, 1)),
  ...each("gain", CHANNELS, r(0, 4, 1)),
  ...each("offset", CHANNELS, r(-0.5, 0.5, 0)),
  contrast: r(0, 3, 1),
  pivot: r(0, 1, 0.5),
  highlights: r(-100, 100, 0),
  shadows: r(-100, 100, 0),
  whites: r(-100, 100, 0),
  blacks: r(-100, 100, 0),
  shadowA: r(-0.1, 0.1, 0),
  shadowB: r(-0.1, 0.1, 0),
  midA: r(-0.1, 0.1, 0),
  midB: r(-0.1, 0.1, 0),
  highA: r(-0.1, 0.1, 0),
  highB: r(-0.1, 0.1, 0),
  zoneBalance: r(-1, 1, 0),
  density: r(0, 2, 0),
  vibrance: r(-100, 100, 0),
  saturation: r(0, 3, 1),
  lutMix: r(0, 1, 1),
  lookMix: r(0, 1, 1),
  ...FINISH_RANGES,
} as Record<GradeNumber, Range>;

const CURVES: GradeCurve[] = [
  "curve",
  "curveR",
  "curveG",
  "curveB",
  "hueHue",
  "hueSat",
  "hueLuma",
  "lumaSat",
  "satSat",
];

/** The words' defaults: every one the identity. */
export const GRADE_TEXT_DEFAULTS: GradeTexts = {
  input: "rec709",
  ...(Object.fromEntries(CURVES.map((c) => [c, ""])) as Record<GradeCurve, string>),
  warp: "",
  lut: "",
  look: "",
  fitted: "",
};

/** The identity grade: what a clip with no `grade` has. */
export const GRADE_DEFAULTS: Grade = {
  ...GRADE_TEXT_DEFAULTS,
  ...(Object.fromEntries(Object.entries(GRADE_RANGES).map(([k, v]) => [k, v.default])) as Record<
    GradeNumber,
    number
  >),
};

const POINT = /^(\d*\.?\d+)\/(\d*\.?\d+)$/;

/** Why `curve` isn't a curve, or undefined if it is (`""` is). */
export function curveError(curve: string): string | undefined {
  if (curve.trim() === "") return;
  const points = curve.trim().split(/\s+/);
  if (points.length > CURVE_POINTS) return `at most ${CURVE_POINTS} points`;
  let last = -1;
  for (const p of points) {
    const m = p.match(POINT);
    if (!m) return `"${p}" isn't x/y`;
    const [x, y] = [Number(m[1]), Number(m[2])];
    if (x > 1 || y > 1) return `"${p}" is outside 0 to 1`;
    if (x <= last) return "x must rise from one point to the next";
    last = x;
  }
}

/** Why `text` isn't a list of colour warps, or undefined if it is (`""` is). */
export function warpError(text: string): string | undefined {
  const pairs = text.trim().split(/\s+/).filter(Boolean);
  if (pairs.length > WARPS) return `at most ${WARPS} colours`;
  for (const p of pairs) {
    const m = p.match(WARP);
    if (!m) return `"${p}" isn't from>to, two colours like c48a7e>c58f72`;
    const rgb = [0, 2, 4].map((i) => Number.parseInt((m[1] as string).slice(i, i + 2), 16));
    if (Math.max(...rgb) - Math.min(...rgb) < 8)
      return `"${m[1]}" is a grey, and a warp moves only colours: use temperature, tint or the wheels`;
  }
}

export type GradeCheck = { ok: true; grade: Grade } | { ok: false; error: string };

/**
 * Checks a grade from the page, the agent or a project file, and fills in
 * what it leaves out. Settings it doesn't know are an error, not ignored, so
 * a misspelt one doesn't pass for the identity.
 */
export function checkGrade(raw: unknown): GradeCheck {
  const fail = (error: string): GradeCheck => ({ ok: false, error });
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return fail("a grade is an object");
  const grade: Record<string, unknown> = { ...GRADE_DEFAULTS };
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    const range = Object.hasOwn(GRADE_RANGES, key) ? GRADE_RANGES[key as GradeNumber] : undefined;
    if (range) {
      if (typeof value !== "number" || !Number.isFinite(value))
        return fail(`${key} must be a number`);
      if (value < range.min || value > range.max)
        return fail(`${key} must be from ${range.min} to ${range.max}`);
    } else if (key === "input") {
      if (!GRADE_INPUTS.includes(value as GradeInput))
        return fail(`input must be one of ${GRADE_INPUTS.join(", ")}`);
    } else if (key === "look") {
      if (value !== "" && !GRADE_LOOKS.includes(value as GradeLook))
        return fail(`look must be "" or one of ${GRADE_LOOKS.join(", ")}`);
    } else if (key === "lut") {
      if (value !== "" && !(typeof value === "string" && LUT_NAME.test(value)))
        return fail('lut must be "" or a library name: lower case letters, digits and dashes');
    } else if ((CURVES as string[]).includes(key)) {
      const why = typeof value === "string" ? curveError(value) : "must be a string";
      if (why) return fail(`${key}: ${why}`);
    } else if (key === "warp") {
      const why = typeof value === "string" ? warpError(value) : "must be a string";
      if (why) return fail(`warp: ${why}`);
    } else if (key === "fitted") {
      if (typeof value !== "string" || value.length > 96)
        return fail("fitted is a mark, not a setting: leave it out");
    } else return fail(`${key} isn't a grade setting`);
    grade[key] = value;
  }
  return { ok: true, grade: grade as Grade };
}

/**
 * What a reference match reads a clip through and keeps (docs/COLOUR_PLAN.md
 * F1): its input and light settings, the rest the identity.
 */
export const correction = (g: Grade): Grade => ({
  ...GRADE_DEFAULTS,
  input: g.input,
  exposure: g.exposure,
  temperature: g.temperature,
  tint: g.tint,
});

/** The points a side of most grades' LUT, and of every one the page shows while a control moves. */
export const SMALL = 33;

/**
 * Whether `g` needs the fine LUT, 65 points a side read with tetrahedral
 * interpolation: a curve against hue changes colour faster than 33 points
 * can follow (p99 ΔE2000 2.6 for narrow ones, docs/COLOUR.md §4). Every
 * other grade stays `SMALL`, trilinear, so an old render doesn't change.
 * ponytail: any hue curve counts, broad ones too (0.85 at 33); judge each
 * curve's steepness if the 400 ms bake bites.
 */
export const fine = (g: Grade) => Boolean(g.hueHue.trim() || g.hueSat.trim() || g.hueLuma.trim());

export { GRADE_ABOUT } from "./about.ts";
