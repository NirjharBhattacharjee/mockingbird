/**
 * The ASC CDL (v1.2, clamped), the grade's step 4 (docs/COLOUR.md §2): per
 * channel `clamp01(v·slope + offset)^power`, then saturation about Rec.709
 * luma, clamped again.
 */
import type { Grade } from "./index.ts";
import type { V3 } from "./inputs.ts";

const RGB = ["R", "G", "B"] as const;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
export const luma = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Whether every CDL setting is at its default, so the stage is skipped. */
export const cdlOff = (g: Grade) =>
  g.cdlSat === 1 &&
  RGB.every((k) => g[`cdlSlope${k}`] === 1 && g[`cdlOffset${k}`] === 0 && g[`cdlPower${k}`] === 1);

export function cdl(c: V3, g: Grade): V3 {
  const v = RGB.map(
    (k, i) => clamp((c[i] as number) * g[`cdlSlope${k}`] + g[`cdlOffset${k}`]) ** g[`cdlPower${k}`],
  ) as V3;
  if (g.cdlSat === 1) return v;
  const y = luma(v);
  return v.map((x) => clamp(y + g.cdlSat * (x - y))) as V3;
}
