import { expect, test } from "bun:test";
import { check } from "@mockingbird/timeline";
import { transcriptionAt } from "../src/project/edit.ts";

test("a batch can't change the transcription between two ops that hear (#408)", () => {
  const p = check({ version: 1, clips: [] });
  const german = { op: "set", transcription: { language: "de" } };
  const fix = { op: "fix_word", text: "a", word: "b" };
  const cut = { op: "cut_words", text: "um" };
  expect(() => transcriptionAt(p, [fix, german, cut])).toThrow("Make them in two calls.");
  // Set before both, or after both, or to what it already is: one transcription hears them all.
  expect(transcriptionAt(p, [german, fix, cut])).toEqual({ language: "de" });
  expect(transcriptionAt(p, [fix, cut, german])).toBeUndefined();
  expect(transcriptionAt(p, [german, fix, german, cut])).toEqual({ language: "de" });
});

test("cut_words hears with the transcription the batch set before it (#235)", () => {
  const p = { version: 1, clips: [], texts: [], inserts: [], audio: [] } as unknown as Parameters<
    typeof transcriptionAt
  >[0];
  const set = { op: "set", transcription: { model: "ggml-base.en.bin", language: "en" } };
  const cut = { op: "cut_words", text: "um" };
  expect(transcriptionAt(p, [set, cut])).toEqual({ model: "ggml-base.en.bin", language: "en" });
  // Set after the cut: the cut is made on the words heard before it.
  expect(transcriptionAt(p, [cut, set])).toBeUndefined();
});
