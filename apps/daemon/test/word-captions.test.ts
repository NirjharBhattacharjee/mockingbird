import { describe, expect, test } from "bun:test";
import { parseSrt, toSrt } from "@mockingbird/captions";
import { wordCaptions } from "../src/captions/cues.ts";

describe("wordCaptions", () => {
  const w = (word: string, start: number, end: number) => ({
    word,
    startMs: start * 1000,
    endMs: end * 1000,
    probability: 1,
  });
  const cues = (srt: string) =>
    srt.split("\n\n").map((block) => {
      const [, time = "", text = ""] = block.split("\n");
      return `${time.replace(/00:00:/g, "")} ${text}`;
    });

  test("Chinese and Japanese join without spaces, about four characters a word of perCue (#276)", () => {
    const words = [..."今日は新しいカメラを試しました"].map((c, i) => w(c, i * 0.1, i * 0.1 + 0.1));
    const lines = wordCaptions([{ from: 0, to: 2 }], [words], { lit: false })
      .split("\n\n")
      .map((b) => b.split("\n")[2]);
    expect(lines).toEqual(["今日は新しいカメラを試し", "ました"]);
    // The spoken character is marked inside the line, which render draws without spaces.
    const lit = parseSrt(wordCaptions([{ from: 0, to: 2 }], [words.slice(0, 3)]))[1]?.text;
    expect(lit).toBe("今*日*は");
  });

  test("CJK punctuation joins without a space and ends a cue (#276)", () => {
    const words = ["試しました", "。", "次"].map((c, i) => w(c, i * 0.3, i * 0.3 + 0.3));
    const lines = wordCaptions([{ from: 0, to: 2 }], [words], { lit: false })
      .split("\n\n")
      .map((b) => b.split("\n")[2]);
    expect(lines).toEqual(["試しました。", "次"]);
  });

  test("a sentence ends a cue in Hindi, Bangla, Arabic and Urdu, and before a closing quote (#937)", () => {
    for (const [end, next] of [
      ["है।", "क्या"],
      ["रामः॥", "अथ"],
      ["ভালো।", "আমি"],
      ["الكاميرا؟", "أنا"],
      ["ہے۔", "یہ"],
      ["done.”", "Next"],
      ["fini.»", "Puis"],
    ] as const) {
      const srt = wordCaptions([{ from: 0, to: 2 }], [[w(end, 0, 0.3), w(next, 0.3, 0.6)]], {
        lit: false,
      });
      expect(cues(srt).map((c) => c.split(" ").at(-1))).toEqual([end, next]);
    }
  });

  test("a cue never shows more than 20 characters a second (#276)", () => {
    // Three long words said in 0.6 s: 30 characters would be 50 a second.
    const srt = wordCaptions(
      [{ from: 0, to: 2 }],
      [
        [
          w("extraordinarily", 0, 0.2),
          w("uncharacteristic", 0.2, 0.4),
          w("misunderstanding", 0.4, 0.6),
        ],
      ],
      { lit: false },
    );
    expect(cues(srt).length).toBe(3);
  });

  test("lights each word in turn, a few words a cue, timed to the finished video", () => {
    const srt = wordCaptions(
      [
        { from: 10, to: 12 },
        { from: 20, to: 21 },
      ],
      [
        [w("so", 10.1, 10.3), w("this", 10.3, 10.6), w("is", 10.6, 10.8), w("it.", 10.8, 11.2)],
        [w("Watch", 20.1, 20.5)],
      ],
    );
    // The page is written once, each word after the first with its start (#354).
    expect(cues(srt)).toEqual([
      "00,100 --> 00,800 so <00:00:00,300>this <00:00:00,600>is",
      "00,800 --> 01,400 *it*",
      "02,100 --> 02,700 *Watch*",
    ]);
    // Render reads it as one cue a word, each lighting its word.
    expect(cues(toSrt(parseSrt(srt)))).toEqual([
      "00,100 --> 00,300 *so* this is",
      "00,300 --> 00,600 so *this* is",
      "00,600 --> 00,800 so this *is*",
      // A new cue after three words; the full stop goes, and the last word stays up 0.2 s more.
      "00,800 --> 01,400 *it*",
      // The second clip starts 2 seconds into the video.
      "02,100 --> 02,700 *Watch*",
    ]);
  });

  test("starts a new cue after a pause, and keeps a word whose middle is in the clip", () => {
    const srt = wordCaptions(
      [{ from: 0, to: 5 }],
      [[w("one", 0, 0.3), w("two", 1, 1.3), w("three", 4.8, 5.1), w("cut", 5.0, 5.6)]],
      { lit: false, upper: true },
    );
    expect(cues(srt)).toEqual([
      "00,000 --> 00,500 ONE",
      "01,000 --> 01,500 TWO",
      // Said across the end of the clip: kept, and cut off with it.
      "04,800 --> 05,000 THREE",
    ]);
  });

  test("doesn't carry a caption past its clip into the next shot", () => {
    const srt = wordCaptions(
      [
        { from: 0, to: 1 },
        { from: 5, to: 6 },
      ],
      [[w("bye", 0.5, 0.95)], [w("hi", 5.1, 5.4)]],
      { lit: false },
    );
    // "bye" ends 0.15 s before "hi" starts, but its clip ends at 1 s.
    expect(cues(srt)).toEqual(["00,500 --> 01,000 bye", "01,100 --> 01,600 hi"]);
  });

  test("a lit cue marks the word without Whisper's leading space (#527)", () => {
    const words = [w(" Hi.", 0, 0.3), w(" Watch", 1, 1.3), w(" this", 1.3, 1.6)];
    const srt = wordCaptions([{ from: 0, to: 2 }], [words]);
    expect(parseSrt(srt).map((c) => c.text)).toEqual(["*Hi*", "*Watch* this", "Watch *this*"]);
  });
});
