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

/** A timeline's captions. */
export type Captioned = {
  /** Whether the engine's caption line is on. */
  captions: boolean;
  /** Captions a page draws (`draw: false`, #1322): their words can be fixed, with no line of the engine's to move. */
  captionsByPage?: true;
  /** Where the captions sit in the picture, as a text's `y`, when they're on (#387). */
  captionsY?: number;
  /** The words fixed by hand: they're read again when this changes, version or not (#454). */
  fixes?: string;
};

/** The word said `at` seconds into `clip` reads `word` in the captions from now on. */
export type FixWord = { op: "fix_word"; clip: string; at: number; word: string };
