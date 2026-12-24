import type { AsrWord } from "@mockingbird/asr";
import { SPACELESS } from "@mockingbird/timeline";

const breaker = new Intl.Segmenter(undefined, { granularity: "word" });

/**
 * Which of `tokens` start a word with no space before it (#868): in a script
 * without spaces, those where the platform's word breaker starts one, and an
 * opening bracket or quote. Letters and digits of other scripts stay on the
 * word they touch ("2024年"), so a caption shows them as they were written.
 */
export function unspacedStarts(tokens: string[]): Set<number> {
  const out = new Set<number>();
  if (!tokens.some((t) => SPACELESS.test(t))) return out;
  const breaks = new Set([...breaker.segment(tokens.join(""))].map((s) => s.index));
  let at = 0;
  tokens.forEach((t, i) => {
    const [first = ""] = t;
    const before = [...(tokens[i - 1] ?? "")].at(-1) ?? "";
    const starts = /\p{L}/u.test(first)
      ? SPACELESS.test(first) &&
        !/[\p{Ps}\p{Pi}]/u.test(before) &&
        (SPACELESS.test(before) || !/[\p{L}\p{N}]/u.test(before))
      : /[\p{Ps}\p{Pi}]/u.test(first) && SPACELESS.test(tokens[i - 1] ?? "");
    if (starts && breaks.has(at)) out.add(i);
    at += t.length;
  });
  return out;
}

/** The most words a sound tag runs to: "[Music playing in the background]" is five. */
const TAG_WORDS = 8;

/**
 * Takes sound tags longer than a word out of `words`, from the one with "["
 * to the one with "]" (#937). A "[" not closed within TAG_WORDS is left alone.
 */
export function dropTags(words: AsrWord[]): void {
  for (let i = 0; i < words.length; i++) {
    const open = words[i] as AsrWord;
    if (!/\[[^\]]*$/.test(open.word)) continue;
    const n = words.slice(i + 1, i + TAG_WORDS).findIndex((w) => w.word.includes("]"));
    const close = words[i + 1 + n];
    if (n < 0 || !close) continue;
    open.word = open.word.replace(/\[[^\]]*$/, "");
    close.word = close.word.replace(/^[^\]]*\]/, "");
    words.splice(i + 1, n);
  }
}
