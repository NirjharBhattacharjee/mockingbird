/**
 * A reference match from files (#561, docs/COLOUR_PLAN.md F1): reads the
 * reference's shots and the clip through `inspect/samples.ts`, runs
 * `matchSamples`, and saves the LUT it makes to the library. A stub until F1
 * lands; `color_match` (F5) and the colour tab's Match (F6) call it.
 */
import type { Grade, MatchOptions, MatchResult } from "@mockingbird/grade";

/** A file and, for a video, the stretch of it to read. */
export type Source = { path: string; from?: number; to?: number };

export type MatchRequest = {
  reference: Source;
  clip: Source;
  /** The clip's grade now; the identity if it has none. */
  base?: Grade;
  options?: Partial<MatchOptions>;
};

/** The match, and where its LUT was saved when it made one. */
export async function matchFiles(_r: MatchRequest): Promise<MatchResult & { lutPath?: string }> {
  throw new Error("The reference match isn't built yet (#561).");
}
