import type { CaptionWord, HandEdit } from "@mockingbird/wire";

/** What the fake's captioned videos say, with "Gemini" heard as "Jemini" (#408). */
const SAID = "Today Jemini ships, and it reads the whole screen. Jemini wins.";

/** Each video's caption words, kept per thread so a fix stays where it was made. */
export function fakeCaptions() {
  const kept = new Map<string, CaptionWord[]>();
  const of = (thread: string, video: string) => {
    const key = `${thread}\n${video}`;
    let words = kept.get(key);
    if (!words) {
      words = SAID.split(" ").map((word, i) => ({ clip: "c1", at: i * 0.4, t: i * 0.4, word }));
      kept.set(key, words);
    }
    return words;
  };
  const mine = (thread: string) => [...kept].filter(([k]) => k.startsWith(`${thread}\n`));
  return {
    words: async (thread: string, video: string) => ({ words: of(thread, video) }),
    /**
     * A hand edit's fixed words, checked: it throws before anything changes if
     * a word isn't there. What it gives puts them in, once the edit has gone through.
     */
    fix(thread: string, e: HandEdit): () => void {
      const fixes = e.ops.flatMap((op) => {
        if (op.op !== "fix_word") return [];
        const w = of(thread, e.video).find((x) => x.clip === op.clip && x.at === op.at);
        if (!w) throw new Error("No word is said there any more. Reload the page.");
        return [{ w, word: op.word }];
      });
      return () => {
        for (const { w, word } of fixes) {
          // The heard word's punctuation stays, as the engine keeps it.
          w.word = word + (/[.,?!]$/.test(word) ? "" : (/[.,?!]$/.exec(w.word)?.[0] ?? ""));
        }
      };
    },
    /** A thread's words as they are now, for its version history. */
    copy: (thread: string) => structuredClone(mine(thread)),
    /** Puts back what `copy` gave: words fixed since read as they were heard again. */
    restore(thread: string, was: [string, CaptionWord[]][]) {
      for (const [k] of mine(thread)) kept.delete(k);
      for (const [k, words] of structuredClone(was)) kept.set(k, words);
    },
  };
}
