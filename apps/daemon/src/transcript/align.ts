import type { Word } from "@mockingbird/timeline";
import type { Span } from "./words.ts";

/** The index of the first of `sorted` that `past` holds for, as `past` goes false to true; its length if none. */
function firstIndex<T>(sorted: T[], past: (t: T) => boolean): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (past(sorted[mid] as T)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Each word's start and end from where DTW put it and the silences around
 * it: it starts where the last silence before its first point ends, and
 * ends where the first silence after its last point begins, never past the
 * points of the words either side. With no silence there, halfway to the
 * next word's point. A word with no point keeps Whisper's times, which drift
 * up to half a second over a 30-second window; on a recorded talk they put
 * "create" 0.5 s early, inside the pause before it.
 */
export function align(words: (Word & { at?: [number, number] })[], gaps: Span[]): Word[] {
  const ms = (t: number) => Math.round(t * 1000) / 1000;
  return words.map((w, i) => {
    const { word, start, end, at } = w;
    if (!at) return { word, start, end };
    const [first, last] = at;
    const prev = words[i - 1]?.at?.[1];
    const next = words[i + 1]?.at?.[0];
    // `gaps` are sorted and apart (from `union`), so a binary search finds each (#335).
    const b = gaps[firstIndex(gaps, (g) => g.to > first) - 1];
    const before = b && (prev === undefined || b.to >= prev) ? b : undefined;
    const a = gaps[firstIndex(gaps, (g) => g.from >= last)];
    const after = a && (next === undefined || a.from <= next) ? a : undefined;
    const from = before
      ? before.to
      : prev === undefined
        ? Math.min(start, first)
        : (prev + first) / 2;
    const to = after ? after.from : next === undefined ? Math.max(end, last) : (last + next) / 2;
    return { word, start: ms(from), end: ms(Math.max(from, to)) };
  });
}
