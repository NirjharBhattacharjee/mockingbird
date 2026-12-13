/**
 * Colour metrics (#564, docs/COLOUR_PLAN.md F4): one picture's read in
 * Oklab, and a clip against a reference. A stub until F4 lands; the
 * signatures are the contract F1 and F5 build against.
 */
import type { ColourRead, Metrics, Samples } from "./index.ts";

/** `s`'s colour, as `ColourRead` describes it. */
export function read(_s: Samples): ColourRead {
  throw new Error("The colour metrics aren't built yet (#564).");
}

/** `clip` against `reference`; `paired` when they're the same pixels, which adds ΔE2000 pixel by pixel. */
export function compare(_clip: Samples, _reference: Samples, _paired = false): Metrics {
  throw new Error("The colour metrics aren't built yet (#564).");
}
