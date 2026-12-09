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
