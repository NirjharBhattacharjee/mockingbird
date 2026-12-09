import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { describe as changes } from "../src/changes.ts";
import { apply, check, compile, fixed, outline, type Project, transcript } from "../src/index.ts";

/** Words caption fixes are made on (#408): "Gemini" misheard twice, once as "Jemmy nigh". */
const said = (
  [
    [" Today", 0.0, 0.4],
    [" Jemini", 0.5, 0.9],
    [" ships,", 0.95, 1.3],
    [" and", 1.4, 1.5],
    [" Jemini", 2.0, 2.4],
    [" wins.", 2.45, 2.8],
  ] as const
).map(([word, start, end]) => ({ word, start, end }));
const words = (path: string) => (path === "a.mp4" ? said : []);
const talk = (): Project =>
  check({
    version: 1,
    clips: [
      { id: "c1", path: "a.mp4", from: 0, to: 1.35 },
      { id: "c2", path: "a.mp4", from: 1.35, to: 3 },
    ],
  });
const fix = (p: Project, op: Record<string, unknown>) =>
  apply(p, [{ op: "fix_word", ...op }], words).project;

describe("fix_word", () => {
  test("a quoted word is fixed in the project, and the transcript reads it so", () => {
    const p = fix(talk(), { text: "jemini", clip: "c1", word: "Gemini" });
    expect(p.words).toEqual([{ path: "a.mp4", at: 0.5, word: "Gemini" }]);
    const read = transcript(p, "p.json", words);
    expect(read).toContain("Today Gemini ships,");
    // Only the one asked for: the other is in c2.
    expect(read).toContain("and Jemini wins.");
    expect(outline(p, "p.json")).toContain("words fixed by hand: 1");
  });

  test("said twice, it asks which unless all: true; by time in a clip it takes the word there", () => {
    expect(() => fix(talk(), { text: "Jemini", word: "Gemini" })).toThrow(
      'ops[0] (fix_word): "Jemini" is said 2 times; give its clip, or at, or all: true',
    );
    const all = fix(talk(), { text: "Jemini", all: true, word: "Gemini" });
    expect(all.words?.map((f) => f.at)).toEqual([0.5, 2]);
    // 0.7 s into c2 (from 1.35) is 2.05 in the source: the second "Jemini".
    expect(fix(talk(), { clip: "c2", at: 0.7, word: "Gemini" }).words).toEqual([
      { path: "a.mp4", at: 2, word: "Gemini" },
    ]);
    const quiet = apply(talk(), [{ op: "add", type: "clip", path: "a.mp4", from: 4, to: 6 }]);
    expect(() => fix(quiet.project, { clip: "c3", at: 1, word: "x" })).toThrow(
      "no word is said 1s into c3",
    );
  });

  test("a fixed word keeps the heard one's punctuation, is matched by cut_words, and fixing it back drops it", () => {
    const p = fix(talk(), { text: "ships", word: "launches" });
    expect(fixed(said, p.words, "a.mp4")[2]?.word).toBe(" launches,");
    const cut = apply(p, [{ op: "cut_words", text: "launches" }], words);
    expect(cut.notes[0]).toStartWith('cut "launches,"');
    const back = apply(p, [{ op: "fix_word", text: "launches", word: "ships" }], words).project;
    expect(back.words).toBeUndefined();
  });

  test("a word fixed again replaces its fix, and render gets every fix by absolute path", () => {
    const once = fix(talk(), { text: "jemini", clip: "c1", word: "Gemni" });
    const twice = fix(once, { text: "gemni", word: "Gemini" });
    expect(twice.words).toEqual([{ path: "a.mp4", at: 0.5, word: "Gemini" }]);
    expect(compile(twice, "/p").words).toEqual([
      { path: resolve("/p", "a.mp4"), at: 0.5, word: "Gemini" },
    ]);
  });

  test("a fix on a word heard again a little off still finds it; one far off fixes nothing", () => {
    const fixes = [{ path: "a.mp4", at: 0.6, word: "Gemini" }];
    expect(fixed(said, fixes, "a.mp4")[1]?.word).toBe(" Gemini");
    expect(fixed(said, [{ ...fixes[0], at: 3.5 } as never], "a.mp4")).toEqual(said);
    expect(fixed(said, fixes, "b.mp4")).toBe(said);
  });

  test("needs the engine's words, and a word on one line", () => {
    expect(() => apply(talk(), [{ op: "fix_word", text: "ships", word: "x" }])).toThrow(
      "fix_word needs the transcript",
    );
    expect(() => fix(talk(), { text: "ships", word: "two\nlines" })).toThrow(
      "word must be the word as it should read, on one line",
    );
    expect(() => check({ ...talk(), words: [{ path: "a.mp4", at: 1 }] })).toThrow(
      "words[0].word must be",
    );
  });

  test("a version says which word now reads otherwise, with the frame it's said on", () => {
    const p = fix(talk(), { text: "jemini", clip: "c1", word: "Gemini" });
    expect(changes(talk(), p)).toEqual([
      {
        text: 'A word in the captions now reads "Gemini"',
        before: { path: "a.mp4", t: 0.5 },
        after: { path: "a.mp4", t: 0.5 },
        what: { noun: "word", id: "a.mp4\n0.5", verb: "fixed" },
      },
    ]);
    expect(changes(p, talk())[0]?.text).toBe('"Gemini" reads as heard again');
  });
});
