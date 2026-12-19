/**
 * Colour spaces every colour feature shares (docs/COLOUR_PLAN.md,
 * foundation): display signal to light, Oklab and OkLCh (Ottosson 2020),
 * CIELAB and CIEDE2000 (Sharma, Wu and Dalal 2005), the soft tonal zones,
 * and what counts as skin. Plain maths on numbers, no I/O.
 *
 * The display signal is decoded with the same 2.4 power `gradePixel` uses,
 * so a colour here is the colour the LUT sees.
 */
import type { V3 } from "./inputs.ts";

/** Display signal to linear light, keeping the sign of values out of range. */
export const toLinear = (v: number) => Math.sign(v) * Math.abs(v) ** 2.4;
/** Linear light to display signal. */
export const toDisplay = (v: number) => Math.sign(v) * Math.abs(v) ** (1 / 2.4);

/** Linear Rec.709 / sRGB primaries to Oklab: L 0-1, a and b about ±0.4. */
export function linearToOklab([r, g, b]: V3): V3 {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToLinear([L, a, b]: V3): V3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** A display colour (0-1, as the LUT sees it) to Oklab, and back. */
export const displayToOklab = (c: V3) =>
  linearToOklab([toLinear(c[0]), toLinear(c[1]), toLinear(c[2])]);
export const oklabToDisplay = (c: V3) => oklabToLinear(c).map(toDisplay) as V3;

/** Oklab to OkLCh: lightness, chroma, hue in degrees from 0 to 360. */
export function toLch([L, a, b]: V3): V3 {
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return [L, Math.hypot(a, b), h < 0 ? h + 360 : h];
}

export function fromLch([L, C, h]: V3): V3 {
  const t = (h * Math.PI) / 180;
  return [L, C * Math.cos(t), C * Math.sin(t)];
}

/** `b - a` in degrees, from −180 to 180: counter-clockwise is +. */
export function hueDelta(a: number, b: number): number {
  const d = (((b - a) % 360) + 540) % 360;
  return d - 180;
}

const D65: V3 = [0.95047, 1, 1.08883];
const labF = (t: number) => (t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29);

/** Linear Rec.709 to CIELAB (D65, L 0-100), for ΔE2000. */
export function linearToLab([r, g, b]: V3): V3 {
  const x = labF((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / D65[0]);
  const y = labF((0.2126729 * r + 0.7151522 * g + 0.072175 * b) / D65[1]);
  const z = labF((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / D65[2]);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

export const displayToLab = (c: V3) => linearToLab(c.map(toLinear) as V3);

const rad = Math.PI / 180;
const p7 = (c: number) => Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));

/** CIEDE2000 between two CIELAB colours: under 1 is invisible, over 5 a different colour. */
export function deltaE2000([L1, a1, b1]: V3, [L2, a2, b2]: V3): number {
  const g = 0.5 * (1 - p7((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2));
  const [A1, A2] = [(1 + g) * a1, (1 + g) * a2];
  const [C1, C2] = [Math.hypot(A1, b1), Math.hypot(A2, b2)];
  const hue = (b: number, a: number) =>
    b === 0 && a === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360;
  const [h1, h2] = [hue(b1, A1), hue(b2, A2)];
  const zero = C1 * C2 === 0;
  const dh = zero
    ? 0
    : Math.abs(h2 - h1) <= 180
      ? h2 - h1
      : h2 - h1 > 180
        ? h2 - h1 - 360
        : h2 - h1 + 360;
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh * rad) / 2);
  const L = (L1 + L2) / 2;
  const C = (C1 + C2) / 2;
  const H = zero
    ? h1 + h2
    : Math.abs(h1 - h2) <= 180
      ? (h1 + h2) / 2
      : h1 + h2 < 360
        ? (h1 + h2 + 360) / 2
        : (h1 + h2 - 360) / 2;
  const T =
    1 -
    0.17 * Math.cos((H - 30) * rad) +
    0.24 * Math.cos(2 * H * rad) +
    0.32 * Math.cos((3 * H + 6) * rad) -
    0.2 * Math.cos((4 * H - 63) * rad);
  const sl = 1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2);
  const sc = 1 + 0.045 * C;
  const sh = 1 + 0.015 * C * T;
  const rt = -Math.sin(2 * 30 * Math.exp(-(((H - 275) / 25) ** 2)) * rad) * 2 * p7(C);
  const [x, y, z] = [(L2 - L1) / sl, (C2 - C1) / sc, dH / sh];
  return Math.sqrt(x * x + y * y + z * z + rt * y * z);
}

/**
 * How much Oklab lightness `L` belongs to the shadows, mids and highlights,
 * adding to 1: `(1 − x)²`, `2x(1 − x)`, `x²` with `x = L^(2^−balance)`, so a
 * `balance` above 0 counts more of the picture as highlights.
 */
export function zoneWeights(L: number, balance = 0): V3 {
  const c = Math.min(1, Math.max(0, L));
  const x = balance ? c ** (2 ** -balance) : c;
  return [(1 - x) ** 2, 2 * x * (1 - x), x * x];
}

/**
 * The skin-tone line (123° on a Rec.709 vectorscope) in OkLCh: 45° (44.1° to
 * 45.6° over luma 0.4 to 0.75 and chroma 0.05 to 0.15 on the vectorscope).
 */
export const SKIN_HUE = 45;

/** Rec.709 luma of a display colour. */
export const luma = ([r, g, b]: V3) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * How far a display colour sits from the skin locus, 1 at its edge
 * (color-grade-ai's `grade_metrics.py`, MIT). In BT.601 Cb and Cr (0-255)
 * skin of every tone lies on one narrow line: darker skin has more Cb and
 * less Cr. The ellipse runs along that line, 17 either way of (112, 149),
 * and is 8 wide on the flushed side across it and 4.5 on the side where
 * wood, khaki and amber sit.
 */
export function skinScore([r, g, b]: V3): number {
  const cb = 128 + 255 * (-0.168736 * r - 0.331264 * g + 0.5 * b) - 112;
  const cr = 128 + 255 * (0.5 * r - 0.418688 * g - 0.081312 * b) - 149;
  const along = (cb - cr) / Math.SQRT2;
  const across = (cb + cr) / Math.SQRT2;
  return (along / 17) ** 2 + (across / (across >= 0 ? 8 : 4.5)) ** 2;
}

/** Whether a display colour is skin: on the locus, luma 0.10 to 0.96 (darker or brighter has no colour to read). */
export function isSkinRgb(c: V3): boolean {
  const y = luma(c);
  return y >= 0.1 && y <= 0.96 && skinScore(c) <= 1;
}

/**
 * How skin-like a display colour is, 0 to 1: `isSkinRgb`'s ellipse and luma
 * range with soft edges, the ellipse fading out by 1.25 times its size.
 */
export function skinWeight(c: V3): number {
  const y = luma(c);
  const unit = (v: number) => Math.min(1, Math.max(0, v));
  return unit((1.5625 - skinScore(c)) / 0.5625) * unit((y - 0.07) / 0.03) * unit((0.99 - y) / 0.03);
}

/** Whether an Oklab colour is skin, by `isSkinRgb`. */
export const isSkin = (lab: V3) => isSkinRgb(oklabToDisplay(lab));

/** The least share of a picture that's skin before skin is measured. */
export const SKIN_MIN = 0.01;
