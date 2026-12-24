/**
 * Log or Rec.709, read from the picture's shape (#577), ported from
 * color-grade-ai's `footage_type.py` (MIT). A frame grab carries no
 * metadata, and a grade fitted to log as if it were Rec.709 is confidently
 * wrong, so the verdict is measured and has a third answer: ambiguous, when
 * a very flat Rec.709 grade and log measure the same. Ambiguous never
 * guesses; the user says which.
 *
 * Every number is on the signal lut3d sees: a video-range file's code value
 * stretched to 0-1, as a player shows it. color-grade-ai's synthetic log is
 * the code value over 1023, so its black threshold (0.06) is re-measured
 * here: S-Log3 and LogC3 black sit at 0.036, V-Log and Canon Log 3 at 0.07,
 * Apple Log at 0.15, a Rec.709 black at 0 to 0.02.
 */
import { luma } from "./colour.ts";
import { quantiles } from "./stats.ts";
import type { Samples } from "./types.ts";

/** Luma's 1st percentile, 99th, their distance, the median, where it sits between them (0-1), and mean purity `1 − min/max`. */
export type FootageStats = {
  black: number;
  white: number;
  range: number;
  median: number;
  position: number;
  purity: number;
};

export type Footage = {
  kind: "log" | "display" | "ambiguous";
  /** 0 to 1. */
  confidence: number;
  /** The log signs that showed, in words. */
  signs: string[];
  stats: FootageStats;
};

/** Log never reaches black, keeps headroom, sits in a narrow band and is dull before its conversion. */
const BLACK = 0.03;
const WHITE = 0.8;
const RANGE = 0.55;
const PURITY = 0.35;
/**
 * A log curve spends its code values on the shadows, which lifts the median
 * within the range. A linear remap of Rec.709 leaves it where it was (0.45
 * on the scenes), so it's the one sign a flat grade can't fake.
 */
const POSITION = 0.52;

/** The shape `footage` reads, from luma percentiles and the mean purity. */
export function shape(black: number, median: number, white: number, purity: number): FootageStats {
  const range = white - black;
  return {
    black,
    white,
    range,
    median,
    position: (median - black) / Math.max(range, 1e-6),
    purity,
  };
}

/** `s`'s shape, from every pixel. */
export function footageStats(s: Samples): FootageStats {
  const n = Math.floor(s.rgb.length / 3);
  const L = new Float64Array(n);
  let purity = 0;
  for (let i = 0; i < n; i++) {
    const c: [number, number, number] = [
      s.rgb[i * 3] as number,
      s.rgb[i * 3 + 1] as number,
      s.rgb[i * 3 + 2] as number,
    ];
    L[i] = luma(c);
    const top = Math.max(...c);
    purity += top > 1e-6 ? 1 - Math.min(...c) / top : 0;
  }
  const [black, median, white] = quantiles(L, [0.01, 0.5, 0.99]) as [number, number, number];
  return shape(black, median, white, purity / (n || 1));
}

/**
 * Log, display or ambiguous. Under three of the four shape signs it's
 * display; with three or four and the median high in its range, log;
 * otherwise ambiguous (underexposed log falls back into Rec.709's shape).
 */
export function footage(st: FootageStats): Footage {
  const f = (v: number) => v.toFixed(3);
  const signs = [
    st.black > BLACK && `blacks lifted to ${f(st.black)}`,
    st.white < WHITE && `highlights stop at ${f(st.white)}`,
    st.range < RANGE && `range only ${f(st.range)}`,
    st.purity < PURITY && `dull colour, purity ${f(st.purity)}`,
  ].filter((s): s is string => !!s);
  const fired = signs.length;
  const high = st.position > POSITION;
  if (high) signs.push(`median at ${f(st.position)} of the range, as a log curve puts it`);
  if (fired < 3) return { kind: "display", confidence: 1 - fired / 4, signs, stats: st };
  if (high) return { kind: "log", confidence: Math.min(1, (fired + 1) / 5), signs, stats: st };
  return { kind: "ambiguous", confidence: fired / 4, signs, stats: st };
}

/** The log-or-Rec.709 verdict, with what to do about it. */
export function footageWords(f: Footage): string {
  const signs = f.signs.join(", ");
  if (f.kind === "display")
    return `footage: Rec.709, not log${signs && ` (all it has of log's signs: ${signs})`}`;
  const why = signs && `: ${signs}`;
  if (f.kind === "log")
    return `footage: log (confidence ${Math.round(f.confidence * 100)}%${why}). Set the grade's \`input\` to the camera's curve before balancing; exposure and black targets don't apply to log`;
  return `footage: can't tell log from a very flat Rec.709 grade${why}. Ask the user which it is, and hold back exposure and black targets until they say`;
}
