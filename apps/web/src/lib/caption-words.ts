import type { CaptionWord, HandOp } from "@mockingbird/wire";

/** The most words a line of the captions panel holds. */
const LINE = 20;

/** A video's words as lines to read: a new one at each clip, after a sentence, or once it's full. */
export function captionLines(words: CaptionWord[]): CaptionWord[][] {
  const lines: CaptionWord[][] = [];
  let line: CaptionWord[] = [];
  for (const w of words) {
    if (line.length && (line[0]?.clip !== w.clip || line.length >= LINE)) {
      lines.push(line);
      line = [];
    }
    line.push(w);
    if (/[.?!]["')\]]?$/.test(w.word)) {
      lines.push(line);
      line = [];
    }
  }
  if (line.length) lines.push(line);
  return lines;
}

/** The change that makes `w` read `typed`, or why there's none: nothing typed, or a sign captions can't show. */
export function fixOf(w: CaptionWord, typed: string): HandOp | string | undefined {
  const word = typed.trim();
  if (word === "" || word === w.word) return;
  if (/[{}<>*]/.test(word)) return "A word in the captions can't have { } < > or * in it.";
  return { op: "fix_word", clip: w.clip, at: w.at, word };
}
