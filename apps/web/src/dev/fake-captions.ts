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
  return {
    words: async (thread: string, video: string) => ({ words: of(thread, video) }),
    /** A hand edit's fixed words, once the edit has gone through. */
    fix(thread: string, e: HandEdit) {
      for (const op of e.ops) {
        if (op.op !== "fix_word") continue;
        const w = of(thread, e.video).find((x) => x.clip === op.clip && x.at === op.at);
        if (!w) throw new Error("No word is said there any more. Reload the page.");
        // The heard word's punctuation stays, as the engine keeps it.
        w.word = op.word + (/[.,?!]$/.test(op.word) ? "" : (/[.,?!]$/.exec(w.word)?.[0] ?? ""));
      }
    },
  };
}
