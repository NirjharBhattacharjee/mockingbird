/**
 * What the colour features hand each other (docs/COLOUR_PLAN.md): frames as
 * samples, a reference match's options and result, and the metrics that
 * compare two pictures. Types and a few constants, nothing that runs.
 */
import type { Grade, Range } from "./index.ts";

/**
 * Frames read for measuring or matching (`apps/daemon/src/inspect/samples.ts`):
 * r, g, b triples from 0 to 1, display-referred Rec.709 as a graded picture
 * shows them (raise to 2.4 for light), frame after frame, row after row, with
 * any letterbox cut off.
 */
export type Samples = {
  rgb: Float32Array;
  /** Of each frame, after the letterbox is cut. */
  width: number;
  height: number;
  /** The shot each frame is in, from 0, one per frame: a still is one shot. */
  shots: number[];
  /** Faces found in the frames, when something looked for them (`packages/matte`). */
  faces?: Face[];
  /** Where these pixels are in the whole frame, in shares of it, when a letterbox was cut off. */
  cut?: { x: number; y: number; w: number; h: number };
  /** Where one picture cuts to another between them, in seconds of the file, when that was asked for. */
  cuts?: number[];
  /** The moment each frame is really from, in seconds of the file, when that isn't the middle of its share of the stretch. */
  at?: number[];
};

/** A face in frame `frame`: its box from the frame's top left, in shares of its width and height. */
export type Face = { frame: number; x: number; y: number; w: number; h: number };

export const MATCH_MODES = ["editable", "exact"] as const;
/**
 * `editable`: the match as grade settings, with what they can't express kept
 * as a residual LUT. `exact`: the whole match as one LUT, no settings.
 */
export type MatchMode = (typeof MATCH_MODES)[number];

export type MatchOptions = {
  mode: MatchMode;
  /** How much of the match, 0 to 1: the LUT's `lutMix`, and the settings scaled toward the identity. */
  strength: number;
  /** Degrees skin's hue may move from where it is, or from the reference's skin if it has some. */
  skinLock: number;
  /** 0 matches the reference's whole distribution, content and all; 1 keeps only what every shot agrees on. */
  contentTolerance: number;
  /** How smooth the fitted LUT is: 0 follows the samples, 1 is stiff. */
  smoothness: number;
};

export const MATCH_RANGES: Record<Exclude<keyof MatchOptions, "mode">, Range> = {
  strength: { min: 0, max: 1, default: 1 },
  skinLock: { min: 0, max: 30, default: 4 },
  contentTolerance: { min: 0, max: 1, default: 0.5 },
  smoothness: { min: 0, max: 1, default: 0.5 },
};

export const MATCH_DEFAULTS: MatchOptions = {
  mode: "editable",
  ...(Object.fromEntries(Object.entries(MATCH_RANGES).map(([k, v]) => [k, v.default])) as Omit<
    MatchOptions,
    "mode"
  >),
};

/** ΔE2000 over a set of colours. */
export type Spread = { mean: number; p95: number; max: number };

export type MatchResult = {
  /**
   * The clip's whole grade after the match, the settings that aren't the
   * identity: its input, exposure, temperature, tint and finishing kept, the
   * colour settings fitted, and `lut`/`lutMix` when there's a LUT.
   */
  grade: Partial<Grade>;
  /** The LUT's `.cube` text when `grade.lut` names one; its name is `match-` and its sha256's first 12 hex digits. */
  cube?: string;
  /** ΔE2000 between the settings alone and the full match over the clip's colours: small means the settings are the match. */
  residual: Spread;
  /** How sure each estimate is, 0 to 1, from how much the reference's shots agree: blacks, whites, contrast, shadowTint, midTint, highlightTint, skin, saturation, hues. */
  confidence: Record<string, number>;
  /** The fitted LUT's health: grey stays in order, no cell turns inside out. */
  checks: { monotone: boolean; folds: number; maxSlope: number; maxShift: number };
  /** What the match left out and why, in words: tone across log and Rec.709, the colour transfer's strength. */
  notes: string[];
  /** The clip against the reference before the match and after it. */
  before: Metrics;
  after: Metrics;
};

export const ZONES = ["shadows", "mids", "highlights"] as const;
export type Zone = (typeof ZONES)[number];

/** One picture's colour, in Oklab (L 0-1, a and b about ±0.4). */
export type ColourRead = {
  /** L at the 0.5th, 50th and 99.5th percentiles, and p75 − p25. */
  black: number;
  median: number;
  white: number;
  contrast: number;
  /** Mean L, a, b in each soft zone (`zoneWeights`), and the zone's share of the picture. */
  zones: Record<Zone, { L: number; a: number; b: number; share: number }>;
  /** Skin-like pixels (`isSkin`): their share, OkLCh hue in degrees, chroma and L; absent under 1%. */
  skin?: { share: number; hue: number; chroma: number; L: number };
  /** Six main colours by weighted k-means, largest first. */
  palette: { L: number; a: number; b: number; share: number }[];
  /** Hasler and Süsstrunk's M on the display RGB, 0 to about 1. */
  colourfulness: number;
};

/** A clip against a reference: every delta is the clip's minus the reference's. */
export type Metrics = {
  clip: ColourRead;
  reference: ColourRead;
  /** Sliced Wasserstein-2 distance in Oklab over 64 fixed directions, in JNDs (ΔE_OK of 0.02): all of it, cluster-balanced, L only, a and b only. */
  sw: number;
  swGrade: number;
  swTone: number;
  swColour: number;
  /** W1 and Kolmogorov-Smirnov between the L distributions; curveDist is W1 with the medians lined up (the tone curve's shape). */
  tone: { w1: number; ks: number; curveDist: number };
  /** Per zone: Oklab a, b, L deltas, hue in degrees (counter-clockwise is +) and chroma. */
  zones: Record<Zone, { da: number; db: number; dl: number; dh: number; dc: number }>;
  /** Skin hue in degrees, chroma ratio and L delta; absent unless both have skin. */
  skin?: { dh: number; cRatio: number; dl: number };
  /** Earth mover's distance between the palettes, ΔE2000 cost; the reference's colours with no near counterpart (ΔE2000 over 10), by index. */
  palette: { emd: number; unmatched: number[] };
  /** Only when the two are the same pixels (a grade before and after): ΔE2000 pixel by pixel. */
  de00?: Spread;
};
