/**
 * The reference match (#561, docs/COLOUR_PLAN.md F1): a reference's frames
 * and a clip's frames to a grade. A stub until F1 lands; the signature is
 * the contract F5 and F6 build against.
 */
import type { Grade, MatchOptions, MatchResult, Samples } from "./index.ts";

/**
 * Matches `clip` to `reference`. `clip` is read through `base`'s input,
 * exposure, temperature and tint only (`correction(base)`); the result keeps
 * those and `base`'s finishing, and replaces the other colour settings.
 */
export function matchSamples(
  _reference: Samples,
  _clip: Samples,
  _base: Grade,
  _options: Partial<MatchOptions> = {},
): MatchResult {
  throw new Error("The reference match isn't built yet (#561).");
}
