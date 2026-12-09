/**
 * A video's caption words, to fix one heard wrong by hand (#408).
 *
 *   GET  /api/threads/:id/captions?video=   → CaptionWords
 */

/** One word in the cut, with the fixes in, as the engine hears it. */
export type CaptionWord = {
  /** Its clip, and the seconds into that clip it's said at: what `FixWord` names it by. */
  clip: string;
  at: number;
  /** Its time in the finished video. */
  t: number;
  word: string;
};

export type CaptionWords = { words: CaptionWord[] };

/** The word said `at` seconds into `clip` reads `word` in the captions from now on. */
export type FixWord = { op: "fix_word"; clip: string; at: number; word: string };
