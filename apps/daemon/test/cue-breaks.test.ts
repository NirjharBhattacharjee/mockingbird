import { expect, test } from "bun:test";
import { wordCaptions } from "../src/captions/cues.ts";

const w = (word: string, start: number, end: number) => ({
  word,
  startMs: start * 1000,
  endMs: end * 1000,
  probability: 1,
});
const lines = (srt: string) => srt.split("\n\n").map((b) => b.split("\n").slice(1).join(" "));
const clips = [{ from: 0, to: 5 }];
// Five words 0.3 s apart, each with 0.1 s of quiet after it.
const said = ["a", "b", "c", "d", "e"].map((x, i) => w(x, i * 0.3, i * 0.3 + 0.2));
const cues = (o: { maxSeconds?: number; pauseSeconds?: number }) =>
  lines(wordCaptions(clips, [said], { perCue: 8, lit: false, ...o }));

test("cues break where maxSeconds and pauseSeconds say, the defaults as before (#350)", () => {
  // The page turns once its words span 1.2 s.
  expect(cues({})).toEqual([
    "00:00:00,000 --> 00:00:01,200 a b c d",
    "00:00:01,200 --> 00:00:01,600 e",
  ]);
  expect(cues({ maxSeconds: 1.2, pauseSeconds: 0.5 })).toEqual(cues({}));
  expect(cues({ maxSeconds: 0.5 })).toEqual([
    "00:00:00,000 --> 00:00:00,600 a b",
    "00:00:00,600 --> 00:00:01,200 c d",
    "00:00:01,200 --> 00:00:01,600 e",
  ]);
  // 0.09 s of quiet counts as a pause: one word a cue.
  expect(cues({ pauseSeconds: 0.09 })).toHaveLength(5);
  // The 0.2 s hold into a pause stops where the next page starts, so two cues never overlap.
  expect(cues({ pauseSeconds: 0.09 })[0]).toBe("00:00:00,000 --> 00:00:00,300 a");
});
