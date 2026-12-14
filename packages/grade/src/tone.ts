/**
 * Highlights, shadows, whites and blacks, the grade's step 6 (docs/COLOUR.md
 * §2): one monotone curve `T` on Rec.709 luma, applied so the colour's
 * channels keep their ratios and its hue holds.
 */
import { luma } from "./cdl.ts";
import type { Grade } from "./index.ts";
import type { V3 } from "./inputs.ts";

const clamp = (v: number) => Math.min(1, Math.max(0, v));

export const toneOff = (g: Grade) => !g.highlights && !g.shadows && !g.whites && !g.blacks;

/**
 * `T` on 0-1, three monotone maps one after the other, so it's monotone for
 * every setting: shadows and highlights `y + s·y(1−y)³ + h·y³(1−y)` with s
 * and h up to ±0.9 (ends kept, ±0.095 at most, slope at least 0.1), then
 * blacks `t + b(1−t)³` and whites `t + w·t³` with b and w up to ±0.1 (the
 * ends moved by up to 0.1, a soft knee, y 0.5 by an eighth of that).
 */
export function toneCurve(g: Grade): (y: number) => number {
  const [s, h] = [(0.9 * g.shadows) / 100, (0.9 * g.highlights) / 100];
  const [b, w] = [(0.1 * g.blacks) / 100, (0.1 * g.whites) / 100];
  return (y) => {
    let t = y + s * y * (1 - y) ** 3 + h * y ** 3 * (1 - y);
    t += b * (1 - t) ** 3;
    return t + w * t ** 3;
  };
}

/** Below this luma the curve is added, not multiplied, blending to it from here down. */
const KNEE = 0.05;

/**
 * `c` with its luma `y` taken to `T(y)`: scaled by `T(y)/y`, which keeps the
 * hue exactly, and near black `c + T(y) − y`, where a ratio would blow up.
 * Luma outside 0-1 passes the curve unchanged past its end.
 */
export function tone(c: V3, T: (y: number) => number): V3 {
  const y = luma(c);
  const t = T(clamp(y)) + y - clamp(y);
  const m = clamp(y / KNEE);
  return c.map((v) => (m ? (m * v * t) / y : 0) + (1 - m) * (v + t - y)) as V3;
}
