/**
 * A picture as the reference match reads it, ported from color-grade-ai's
 * `grade_metrics.py` (MIT): the light's colour, where its tones sit, how
 * colourful it is, and skin's hue.
 */
import { displayToOklab, isSkinRgb, luma, SKIN_MIN, toLch } from "./colour.ts";
import type { V3 } from "./inputs.ts";
import { colourfulness } from "./metrics.ts";
import { quantiles } from "./stats.ts";

/** The share of skin at which skin's error counts in full; from `SKIN_MIN` it ramps up. */
export const SKIN_FULL = 0.06;

export type BalanceRead = {
  /** Corrective red and blue gains against green, on display RGB: under 1 is too much of it. */
  gains: [number, number];
  median: number;
  /** Luma's 1st percentile, and its 5th and 95th (the reference match's shadow and highlight). */
  black: number;
  shadow: number;
  highlight: number;
  /** Mean red, green and blue of `lightPixels`. */
  means: V3;
  colourfulness: number;
  /** Skin's share and mean OkLCh hue, when it's at least `SKIN_MIN` of the picture. */
  skin?: { share: number; hue: number };
};

/**
 * The pixels that carry the light's colour. Skin is warm by reflectance and
 * a red prop isn't a red light, so skin, pure colours and crushed or
 * clipped pixels are left out, unless that leaves fewer than 256.
 */
function lightPixels(rgb: ArrayLike<number>, L: Float64Array, skin: Uint8Array): number[] {
  const n = L.length;
  const use: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]] as V3;
    const top = Math.max(...c);
    const purity = top > 1e-6 ? 1 - Math.min(...c) / top : 0;
    const y = L[i] as number;
    if (!skin[i] && purity < 0.45 && y > 0.05 && y < 0.98) use.push(i);
  }
  return use.length < 256 ? Array.from({ length: n }, (_, i) => i) : use;
}

/**
 * The light's colour: Shades of Gray (Minkowski p = 6) blended 60/40 with
 * White Patch (the brightest 1%), both on `lightPixels`.
 */
function gains(rgb: ArrayLike<number>, L: Float64Array, use: number[]): [number, number] {
  const sog = [0, 1, 2].map(
    (k) => (use.reduce((a, i) => a + (rgb[i * 3 + k] as number) ** 6, 0) / use.length) ** (1 / 6),
  ) as V3;
  const [cut] = quantiles(
    Float64Array.from(use, (i) => L[i] as number),
    [0.99],
  ) as [number];
  const bright = use.filter((i) => (L[i] as number) >= cut);
  const wp = [0, 1, 2].map(
    (k) => bright.reduce((a, i) => a + (rgb[i * 3 + k] as number), 0) / (bright.length || 1),
  ) as V3;
  const ratio = (c: V3, k: number) => ((c[k] as number) > 1e-9 ? c[1] / (c[k] as number) : 1);
  const blend = (k: number) => 0.6 * ratio(sog, k) + 0.4 * (bright.length > 10 ? ratio(wp, k) : 1);
  return [blend(0), blend(2)];
}

/** Reads `rgb`, display RGB three numbers a pixel. */
export function readBalance(rgb: ArrayLike<number>): BalanceRead {
  const n = Math.floor(rgb.length / 3);
  const L = new Float64Array(n);
  const skin = new Uint8Array(n);
  let [count, x, y] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const c = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]] as V3;
    L[i] = luma(c);
    if (!isSkinRgb(c)) continue;
    skin[i] = 1;
    const t = (toLch(displayToOklab(c))[2] * Math.PI) / 180;
    [count, x, y] = [count + 1, x + Math.cos(t), y + Math.sin(t)];
  }
  const [black, shadow, median, highlight] = quantiles(L, [0.01, 0.05, 0.5, 0.95]) as [
    number,
    number,
    number,
    number,
  ];
  const use = lightPixels(rgb, L, skin);
  const means = [0, 1, 2].map(
    (k) => use.reduce((a, i) => a + (rgb[i * 3 + k] as number), 0) / use.length,
  ) as V3;
  const read: BalanceRead = {
    gains: gains(rgb, L, use),
    median,
    black,
    shadow,
    highlight,
    means,
    colourfulness: colourfulness({ rgb, n }),
  };
  if (count >= SKIN_MIN * n)
    read.skin = { share: count / n, hue: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 };
  return read;
}
