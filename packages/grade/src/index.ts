/**
 * The grade contract (docs/WORKSPACE_DEMO_PLAN.md, "Colour grading"): what a
 * clip's `grade` effect holds, the range of every setting and its default,
 * and `checkGrade`. Types and numbers only, no package imports, so the page
 * (through `packages/wire`), the engine and the agent's tool all agree.
 *
 * A grade is flat. Anything left out is the identity: the defaults here.
 * The order it's applied in is fixed (input transform, exposure,
 * temperature and tint, display transform, lift/gamma/gain/offset, contrast
 * about `pivot`, curves, saturation, look). That's the engine's to build.
 */

/** The camera's log curve and gamut the footage was shot in. `rec709` does nothing. */
export const GRADE_INPUTS = ["rec709", "slog3", "vlog", "clog3", "logc3", "applelog"] as const;
export type GradeInput = (typeof GRADE_INPUTS)[number];

/** The free looks, `plugin/skills/color-grade/luts/<name>.cube`. `""` is none. */
export const GRADE_LOOKS = ["clean", "punchy", "warm-film", "teal-orange", "faded"] as const;
export type GradeLook = (typeof GRADE_LOOKS)[number];

/** Most points a curve may have. */
export const CURVE_POINTS = 16;

const CHANNELS = ["R", "G", "B", "M"] as const;
type Wheel<K extends string> = { [C in (typeof CHANNELS)[number] as `${K}${C}`]: number };

/** Every setting of a grade. A number's range and default are in `GRADE_RANGES`. */
export type Grade = {
  input: GradeInput;
  /** Stops, in linear light: +1 doubles it. */
  exposure: number;
  /** Warmer above 0, cooler below. */
  temperature: number;
  /** Magenta above 0, green below. */
  tint: number;
  /** About `pivot`; 1 leaves it. */
  contrast: number;
  /** The level contrast turns about, 0 to 1 of the picture. */
  pivot: number;
  /** 0 is black and white. */
  saturation: number;
  /** Curves as up to 16 points `x/y` from 0 to 1, ascending in x, as ffmpeg's `curves` writes them: `0/0 0.5/0.58 1/1`. `""` is straight. */
  curve: string;
  curveR: string;
  curveG: string;
  curveB: string;
  /** One of `GRADE_LOOKS`, or `""`. */
  look: GradeLook | "";
  /** How much of the look, 0 to 1. */
  lookMix: number;
} & Wheel<"lift"> &
  Wheel<"gamma"> &
  Wheel<"gain"> &
  Wheel<"offset">;

export type GradeNumber = {
  [K in keyof Grade]: Grade[K] extends number ? K : never;
}[keyof Grade];
export type GradeCurve = "curve" | "curveR" | "curveG" | "curveB";

export type Range = { min: number; max: number; default: number };

const wheel = <K extends string>(k: K, r: Range) =>
  Object.fromEntries(CHANNELS.map((c) => [`${k}${c}`, r])) as Record<
    `${K}${(typeof CHANNELS)[number]}`,
    Range
  >;

/** The range and default of every numeric setting. */
export const GRADE_RANGES: Record<GradeNumber, Range> = {
  exposure: { min: -5, max: 5, default: 0 },
  temperature: { min: -100, max: 100, default: 0 },
  tint: { min: -100, max: 100, default: 0 },
  contrast: { min: 0, max: 3, default: 1 },
  pivot: { min: 0, max: 1, default: 0.5 },
  saturation: { min: 0, max: 3, default: 1 },
  ...wheel("lift", { min: -1, max: 1, default: 0 }),
  ...wheel("gamma", { min: 0.2, max: 5, default: 1 }),
  ...wheel("gain", { min: 0, max: 4, default: 1 }),
  ...wheel("offset", { min: -0.5, max: 0.5, default: 0 }),
  lookMix: { min: 0, max: 1, default: 1 },
};

const CURVES: GradeCurve[] = ["curve", "curveR", "curveG", "curveB"];

/** The identity grade: what a clip with no `grade` has. */
export const GRADE_DEFAULTS: Grade = {
  input: "rec709",
  curve: "",
  curveR: "",
  curveG: "",
  curveB: "",
  look: "",
  ...(Object.fromEntries(Object.entries(GRADE_RANGES).map(([k, r]) => [k, r.default])) as Record<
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
    } else if ((CURVES as string[]).includes(key)) {
      const why = typeof value === "string" ? curveError(value) : "must be a string";
      if (why) return fail(`${key}: ${why}`);
    } else return fail(`${key} isn't a grade setting`);
    grade[key] = value;
  }
  return { ok: true, grade: grade as Grade };
}
