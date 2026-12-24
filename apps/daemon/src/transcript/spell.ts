import { correctionsFor, namesFor } from "@mockingbird/store";
import { readDictionary } from "./dictionary.ts";

/**
 * Spells words the user's way: their `heard => term` corrections, then names
 * matched by sound, which only works for English (as dictation's cleanup
 * did). The dictionary is read from data.db once, and its patterns and sounds
 * built once per language, however many words or sources are spelled with
 * them (#334). If data.db can't be read, words come out as heard.
 */
export function spellers(log: (m: string) => void): (language: string) => (text: string) => string {
  let dictionary: ReturnType<typeof readDictionary> = [];
  try {
    dictionary = readDictionary();
  } catch (error) {
    log(`warning: couldn't read the dictionary from data.db: ${error}`);
  }
  const corrections = correctionsFor(dictionary);
  let names: ((text: string) => string) | undefined;
  return (language) => {
    if (language !== "en") return corrections;
    names ??= namesFor(dictionary);
    const find = names;
    return (text) => find(corrections(text));
  };
}

/** `spellers` for one language. */
export const speller = (log: (m: string) => void, language: string) => spellers(log)(language);

/** No one pauses this long inside a name, in seconds: words further apart are spelled apart. */
const PAUSE_S = 1;

/**
 * The space before word `i` of a run: a line break, then `i` in base 8, each
 * digit one of Unicode's spaces. Any run of spaces parts two words for the
 * spellers, and one between words they made one is gone with them, so the
 * spaces left say which words those were. (NFC keeps these eight as they are.)
 */
const space = (i: number) =>
  `\n${i.toString(8).replace(/\d/g, (d) => String.fromCharCode(0x2002 + Number(d)))}`;
const SPACE = /\n([\u2002-\u2009]+)/;
const indexOf = (digits: string) =>
  Number.parseInt(
    digits.replace(/./g, (c) => String(c.charCodeAt(0) - 0x2002)),
    8,
  );

/**
 * `words` spelled with `spell` as a line is, so an entry of several words
 * ("cat puck => Catppuccin") is fixed here too (#885), each word keeping its
 * times, in the fields `start` and `end` name, `unit` of them a second. A
 * phrase with as many words as it was heard as keeps each word's own time.
 * Made fewer or more, it's one word, from the first one's start to the last
 * one's end, with the words it was as `parts`.
 */
export function spellRun<K extends string, T extends { word: string } & Record<K, number>>(
  words: T[],
  spell: (text: string) => string,
  [start, end, unit]: readonly [start: K, end: K, unit: number],
): (T & { parts?: T[] })[] {
  const runs: T[][] = [];
  for (const w of words) {
    const last = runs.at(-1)?.at(-1);
    if (last && w[start] - last[end] <= PAUSE_S * unit) runs.at(-1)?.push(w);
    else runs.push([w]);
  }
  return runs.flatMap((run) => {
    const line = run.map((w, i) => (i ? space(i) : "") + w.word).join("");
    // The text of each word or phrase, and between them where the next one starts.
    const split = spell(line).split(SPACE);
    return split.flatMap((text, k) => {
      if (k % 2) return [];
      const from = k ? indexOf(split[k - 1] as string) : 0;
      const to = k + 1 < split.length ? indexOf(split[k + 1] as string) : run.length;
      const was = run.slice(from, to);
      const [first, last] = [was[0] as T, was.at(-1) as T];
      if (was.length === 1) return [{ ...first, word: text }];
      const now = text.split(/\s+/);
      if (now.length === was.length) return was.map((w, i) => ({ ...w, word: now[i] as string }));
      const parts = was.map((w) => ({ ...w, word: spell(w.word) }));
      return [{ ...first, word: text, [end]: last[end], parts }];
    });
  });
}

/** The fields of Whisper's words that `spellRun` reads their times from. */
export const IN_MS = ["startMs", "endMs", 1000] as const;
