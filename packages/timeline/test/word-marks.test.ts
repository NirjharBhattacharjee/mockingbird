import { expect, test } from "bun:test";
import { apply, type Project } from "../src/index.ts";

/** Quoting words whose marks matter, one second a word. */
const project: Project = {
  version: 1,
  clips: [{ id: "c1", path: "a.mp4", from: 0, to: 10 }],
  texts: [],
  inserts: [],
  audio: [],
};
const said = (words: string[]) => () => words.map((word, i) => ({ word, start: i, end: i + 0.8 }));
const cut = (words: string[], text: string) =>
  apply(project, [{ op: "cut_words", text }], said(words)).project;
const fix = (words: string[], text: string) =>
  apply(project, [{ op: "fix_word", text, word: "x" }], said(words)).project;

for (const [script, words, quote] of [
  ["Thai", ["ขี่", "ม้า", "ไป"], "มา"],
  ["Hindi", ["राम", "की", "किताब"], "का"],
  ["Hindi", ["वह", "दीन", "है"], "दिन"],
  ["Bangla", ["তুমি", "কে", "বলো"], "কি"],
] as [string, string[], string][]) {
  test(`${script}: ${quote} isn't a word that differs only in its marks`, () => {
    expect(() => cut(words, quote)).toThrow("isn't said");
    expect(() => fix(words, quote)).toThrow("isn't said");
  });
}

test("of two words that differ only in their marks, the one quoted is found", () => {
  const words = ["ขี่", "ม้า", "แล้ว", "มา"];
  expect(fix(words, "มา").words).toEqual([{ path: "a.mp4", at: 3, word: "x" }]);
  expect(fix(words, "ม้า").words).toEqual([{ path: "a.mp4", at: 1, word: "x" }]);
});

test("Arabic's optional vowels, either way of writing an accent, and spaces don't matter", () => {
  for (const [word, quote] of [
    ["كَتَبَ", "كتب"],
    ["كتب", "كَتَبَ"],
    ["caf\u00e9", "cafe\u0301"],
    ["cafe\u0301", "caf\u00e9"],
    ["\u304c", "\u304b\u3099"],
    ["\u304b\u3099", "\u304c"],
  ] as [string, string][]) {
    expect(fix(["a", word, "b"], quote).words?.[0]?.at).toBe(1);
  }
  for (const quote of ["สวัสดี ทุกคน", "สวัสดีทุกคน"]) {
    expect(cut(["สวัสดี", "ทุกคน", "ไป"], quote).clips[0]?.from).toBeGreaterThan(1);
  }
});
