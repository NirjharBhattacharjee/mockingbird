// The kit's pure helpers: curves, springs, fixed randomness, and word times.

/** A point in pixels. */
export type Pt = [number, number];
/** A rectangle in pixels. */
export type Box = { x: number; y: number; w: number; h: number };

export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

/** A fixed pseudo-random number in [0, 1) for any n: no Math.random, so frames repeat exactly. */
export function hash(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** The curve modern motion design runs on: fast out, long settle (cubic-bezier(.16, 1, .3, 1)). */
export function expo(p: number) {
  const x = clamp(p);
  return x === 1 ? 1 : 1 - 2 ** (-10 * x);
}
/**
 * For exits: a slow start that keeps accelerating (cubic). Not the mirror of
 * `expo`, whose ease-in barely moves for the first two thirds and reads as
 * a pop; an exit has to be seen leaving.
 */
export const easeIn = (p: number) => clamp(p) ** 3;

/** 0 → 1 over [a, a + fadeIn], held, 1 → 0 over [b − fadeOut, b]. How present an element is. */
export function presence(t: number, a: number, b = Infinity, fadeIn = 0.45, fadeOut = 0.35) {
  if (t < a || t > b) return 0;
  return Math.min(expo((t - a) / fadeIn), 1 - easeIn(1 - (b - t) / fadeOut));
}

/**
 * `text` as the letters a reader sees, for type that's drawn one at a time: an
 * emoji with its skin tone or its whole family, and a Bangla or Hindi letter
 * with its vowel sign, stay in one piece.
 */
export const graphemes = (text: string) => [...SEGMENTER.segment(text)].map((s) => s.segment);
const SEGMENTER = new Intl.Segmenter("en", { granularity: "grapheme" });

/** How much of a line's width is left of the `x` it's aligned on. */
export const SHIFT = { left: 0, center: 0.5, right: 1 };

/** A letter of a script written from right to left: Arabic, Hebrew and the like. */
export const RTL =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/** Which way a line of `text` runs: its first letter says, as in a browser's `dir="auto"`. */
export const direction = (text: string) =>
  RTL.test(/\p{L}/u.exec(text)?.[0] ?? "") ? "rtl" : "ltr";

/** "#RRGGBB" or "#RGB" with an alpha, as rgba(). */
export function alpha(hex: string, a: number) {
  if (!hex.startsWith("#")) return hex;
  const long = hex.length < 7 ? hex.replace(/[^#]/g, "$&$&") : hex;
  const n = Number.parseInt(long.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Turn SRT-style cues with the spoken word *marked* into words with their own times. */
export function words(cues: { start: number; end: number; text: string }[]) {
  const out: { text: string; start: number; end: number }[] = [];
  for (const c of cues) {
    const lit = /\*([^*]+)\*/.exec(c.text);
    if (lit?.[1]) out.push({ text: lit[1], start: c.start, end: c.end });
  }
  return out;
}

/** Where to cut a single take so the shot changes every `every` seconds or so: on word starts, never mid-word. */
export function cutPoints(cues: { start: number; end: number; text: string }[], every = 2.2) {
  const cuts: number[] = [];
  let last = 0;
  for (const w of words(cues)) {
    if (w.start - last >= every) {
      cuts.push(w.start);
      last = w.start;
    }
  }
  return cuts;
}

export type Run = {
  text: string;
  weight?: number;
  italic?: boolean;
  family?: string;
  color?: string;
  size?: number;
};
export type Line = string | Run[];

/**
 * A spring released at `start` seconds, moving from `from` to `to`: a mass
 * on a spring with no starting speed. The defaults (stiffness 100, damping
 * 10, mass 1) overshoot a little and settle in about a second.
 */
export function spring(
  t: number,
  { from = 0, to = 1, start = 0, stiffness = 100, damping = 10, mass = 1 } = {},
): number {
  const s = t - start;
  if (s <= 0) return from;
  const w = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  let done: number;
  if (zeta < 1) {
    const wd = w * Math.sqrt(1 - zeta ** 2);
    done = 1 - Math.exp(-zeta * w * s) * (Math.cos(wd * s) + ((zeta * w) / wd) * Math.sin(wd * s));
  } else if (zeta === 1) {
    done = 1 - Math.exp(-w * s) * (1 + w * s);
  } else {
    const root = w * Math.sqrt(zeta ** 2 - 1);
    const [r1, r2] = [-zeta * w + root, -zeta * w - root];
    done = 1 - (r2 * Math.exp(r1 * s) - r1 * Math.exp(r2 * s)) / (r2 - r1);
  }
  return from + (to - from) * done;
}
