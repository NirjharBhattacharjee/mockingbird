export type DictionaryEntry = {
  /** How the word should be written. */
  term: string;
  /** What it sounds like, for a term Whisper keeps mishearing the same way. */
  heard?: string;
  /** A note for whoever reads the list, e.g. "a person". */
  hint?: string;
};

/**
 * Reads the dictionary file: one entry per line, blank lines and `#` comments
 * ignored.
 *
 *   Nirjhar Bhattacharjee        the spelling to use
 *   Catppuccin (a colour theme)  with a note
 *   cat puck => Catppuccin       what it hears => what to write
 */
export function parseDictionary(text: string): DictionaryEntry[] {
  const entries: DictionaryEntry[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.split("#")[0]?.trim();
    if (!line) continue;

    const [heardPart, termPart] = line.includes("=>") ? line.split("=>") : [undefined, line];
    const withHint = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(termPart?.trim() ?? "");
    const term = (withHint?.[1] ?? termPart ?? "").trim();
    if (!term) continue;

    const entry: DictionaryEntry = { term };
    const heard = heardPart?.trim();
    if (heard) entry.heard = heard;
    const hint = withHint?.[2]?.trim();
    if (hint) entry.hint = hint;
    entries.push(entry);
  }
  return entries;
}

/** Escapes a term so it can go in a regex. */
const escapeForRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * What a word is made of, in any script. `\b` knows only ASCII, and a Bangla
 * vowel sign is a mark, not a letter, so without \p{M} কাজ would match inside
 * কাজে. The last two join letters (ZWNJ, ZWJ).
 */
const IN_WORD = "[\\p{L}\\p{M}\\p{N}\\u200c\\u200d]";

/** A word's letters and vowel signs: what two words are compared by when neither has a sound. */
const lettersOf = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}]/gu, "");

/**
 * The `heard => term` fixes, compiled once for a lot of text: the fix for a
 * name mangled the same way every time, which matching by sound can miss.
 * Matching ignores case, and only at word boundaries, so "cat puck" doesn't
 * rewrite "cat pucker".
 */
export function correctionsFor(entries: DictionaryEntry[]): (text: string) => string {
  const fixes = entries.flatMap(({ heard, term }) => {
    if (!heard) return [];
    // Whatever space is between its words, since a run of timed words has its own (#885).
    const found = escapeForRegex(heard.normalize("NFC")).replace(/\s+/g, "\\s+");
    return [{ term, re: new RegExp(`(?<!${IN_WORD})${found}(?!${IN_WORD})`, "giu") }];
  });
  // NFC, so the same letters typed and transcribed two ways still match.
  // A callback, so "$&" or "$1" in a term is written as is, not expanded.
  return (text) =>
    fixes.reduce((out, { term, re }) => out.replace(re, () => term), text.normalize("NFC"));
}

/** Applies the `heard => term` entries once; for a lot of text use `correctionsFor`. */
export const applyCorrections = (text: string, entries: DictionaryEntry[]): string =>
  correctionsFor(entries)(text);

/**
 * A rough sound for a word: the consonant skeleton, with the spellings that
 * differ between transcriptions of the same name folded together. Whisper
 * writes an unfamiliar name as it hears it ("Nurj Harbada Charjee"), so
 * matching the letters never finds it; matching the sounds does.
 */
export function soundOf(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z]/g, "")
      // Aspirated consonants: "bh" and "b" are the same sound to a listener.
      .replace(/([bcdgkpt])h/g, "$1")
      .replace(/ph/g, "f")
      .replace(/(?:sh|ch|j|z|x)/g, "s")
      .replace(/(?:ck|q|k|c)/g, "k")
      .replace(/(?:v|w)/g, "v")
      .replace(/y/g, "i")
      // Vowels carry little of a name's identity once it has been misheard.
      .replace(/[aeiou]/g, "")
      .replace(/(.)\1+/g, "$1")
  );
}

/** Levenshtein distance, for comparing two sounds. */
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = row;
  }
  return previous[b.length] ?? 0;
}

/** Below this, a match is more likely to be a different word than a misheard one. */
const MATCH_THRESHOLD = 0.7;
/** Short words sound like too many other things to risk replacing. */
const MIN_SOUND_LENGTH = 3;
const MIN_TERM_LETTERS = 4;
/** A name can be misheard as several words: "Catppuccin" as "cat pucks in". */
const MAX_EXTRA_WORDS = 2;
/**
 * Charged per word beyond the term's own length, so a span that swallows the
 * word before the name ("with Nurj Harbada Charjee") loses to the name alone.
 */
const EXTRA_WORD_PENALTY = 0.06;

/**
 * Replaces stretches of the transcript that sound like a dictionary term with
 * the term itself. A name is usually misheard as a different number of words
 * than it has ("Nirjhar Bhattacharjee" as three), so each term is compared
 * against spans of one word fewer up to one word more than its own length.
 * Each term's sound is worked out once, for a lot of text use `namesFor`.
 */
export const correctNames = (
  text: string,
  entries: DictionaryEntry[],
  options: { threshold?: number } = {},
): string => namesFor(entries, options)(text);

/** `correctNames` with the terms' sounds worked out now, once, not on every call. */
export function namesFor(
  entries: DictionaryEntry[],
  { threshold = MATCH_THRESHOLD }: { threshold?: number } = {},
): (text: string) => string {
  const terms = entries
    .filter(
      (e) =>
        (soundOf(e.term) || lettersOf(e.term)).length >= MIN_SOUND_LENGTH &&
        lettersOf(e.term).length >= MIN_TERM_LETTERS,
    )
    .map(({ term }) => ({
      term,
      words: term.split(/\s+/).length,
      sound: soundOf(term),
      letters: lettersOf(term),
    }));
  if (terms.length === 0) return (text) => text;
  return (text) => {
    // Each span is compared with every term, so remember each span's sound.
    const sounds = new Map<string, string>();
    const sound = (s: string) => {
      let found = sounds.get(s);
      if (found === undefined) {
        found = soundOf(s);
        sounds.set(s, found);
      }
      return found;
    };
    const like = (a: string, t: (typeof terms)[number]) => {
      let [x, y] = [sound(a), t.sound];
      // soundOf knows only Latin letters: other scripts are compared as written.
      if (!x && !y) [x, y] = [lettersOf(a), t.letters];
      if (!x || !y) return 0;
      // Lengths this far apart can't reach the threshold, so their distance isn't worked out.
      if (1 - Math.abs(x.length - y.length) / Math.max(x.length, y.length) < threshold) return 0;
      return 1 - distance(x, y) / Math.max(x.length, y.length);
    };

    // Breaks a tie on sound: how close a span's letters are to the term's.
    const spelled = (a: string, t: (typeof terms)[number]) => {
      const x = lettersOf(a);
      return 1 - distance(x, t.letters) / Math.max(x.length, t.letters.length, 1);
    };

    const words = text.split(/(\s+)/);
    const isWord = (i: number) => i % 2 === 0 && words[i] !== "";
    for (let i = 0; i < words.length; i += 2) {
      if (!isWord(i)) continue;
      let best: { term: string; score: number; end: number; spelled: number } | undefined;
      // Each span from here is put together once, not again for every term.
      const spansHere = new Map<number, string>();
      const said = (end: number) => {
        const text = spansHere.get(end) ?? words.slice(i, end + 1).join("");
        spansHere.set(end, text);
        return text;
      };
      for (const t of terms) {
        const spans = [t.words - 1];
        for (let extra = 0; extra <= MAX_EXTRA_WORDS; extra++) spans.push(t.words + extra);
        for (const span of spans) {
          if (span < 1) continue;
          const end = i + 2 * (span - 1);
          if (end >= words.length || !isWord(end)) continue;
          const candidate = said(end);
          const whole = like(candidate, t);
          const extra = Math.max(0, span - t.words);
          const score = whole - extra * EXTRA_WORD_PENALTY;
          // Most spans stop here, before the slower work below.
          if (score < threshold || (best && score < best.score)) continue;
          const close = spelled(candidate, t);
          // A soundless last word ties with the span without it: spelling decides ("Socket IO").
          if (best && score === best.score && close <= best.spelled) continue;
          // Keep whatever punctuation ended the span, e.g. the comma in "Chargy,".
          const trailing = /[^\p{L}\p{M}\p{N}]+$/u.exec(candidate)?.[0] ?? "";
          if (span > 1) {
            // Every word in the span has to earn its place: if dropping the one
            // at either end matches the term as well or better, that word isn't
            // part of the name ("and Siddharth Mukherjee"). A word with no sound,
            // like "I", changes nothing, so it ties (#505): then the spelling
            // decides, keeping the "Eau" of "Eau Claire" but not the "I" of
            // "I use Catppuccin".
            const loses = (rest: string) => {
              const without = like(rest, t);
              return whole < without || (whole === without && close <= spelled(rest, t));
            };
            if (
              loses(words.slice(i + 2, end + 1).join("")) ||
              loses(words.slice(i, end - 1).join(""))
            )
              continue;
          }
          best = { term: t.term + trailing, score, end, spelled: close };
        }
      }
      if (best) {
        words.splice(i, best.end - i + 1, best.term);
      }
    }
    return words.join("");
  };
}
