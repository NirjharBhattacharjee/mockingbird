import { expect, test } from "bun:test";
import { SENTENCE_END as ENGINES } from "../../../packages/timeline/src/cut-words";
import { captionLines, fixOf, SENTENCE_END } from "../src/lib/caption-words";

const said = (clip: string, text: string) =>
  text.split(" ").map((word, i) => ({ clip, at: i, t: i, word }));

test("caption words make a line a sentence, a new one at each clip and every 20 words (#408)", () => {
  const words = [...said("c1", "So hello world, this is it. And"), ...said("c2", "then more")];
  expect(captionLines(words).map((l) => l.map((w) => w.word).join(" "))).toEqual([
    "So hello world, this is it.",
    "And",
    "then more",
  ]);
  const long = said("c1", Array.from({ length: 25 }, (_, i) => `w${i}`).join(" "));
  expect(captionLines(long).map((l) => l.length)).toEqual([20, 5]);
});

test("a line ends at a sentence mark in any script, by the engine's own pattern (#937)", () => {
  expect(captionLines(said("c1", "ভালো। আমি")).length).toBe(2);
  expect(captionLines(said("c1", "你好。 再见")).length).toBe(2);
  expect(SENTENCE_END.source).toBe(ENGINES.source);
});

test("a fix is made only of a word typed that captions can show", () => {
  const w = { clip: "c1", at: 1.307, t: 1.31, word: "world," };
  expect(fixOf(w, " planet ")).toEqual({ op: "fix_word", clip: "c1", at: 1.307, word: "planet" });
  expect(fixOf(w, "world,")).toBeUndefined();
  expect(fixOf(w, "  ")).toBeUndefined();
  expect(fixOf(w, "*planet*")).toContain("can't have");
});
