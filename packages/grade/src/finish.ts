/**
 * Film finishing (#563, docs/COLOUR_PLAN.md F3): grain, halation, bloom,
 * vignette, diffusion and sharpening as ffmpeg filters after the grade's
 * LUT, on its 16-bit RGB. A stub until F3 lands: it adds nothing.
 */
import type { FinishSettings } from "./index.ts";

export type FinishContext = {
  /** The picture's width in pixels where the filters run: radii are fractions of it. */
  width: number;
  /** Keeps graph labels apart between clips in one graph; stable across runs. */
  tag: string;
};

/** The filters for `f`, `""` when every amount is 0. */
export function finishFilter(_f: FinishSettings, _ctx: FinishContext): string {
  return "";
}
