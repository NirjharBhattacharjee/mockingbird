import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { describe as changes } from "../src/changes.ts";
import {
  apply,
  check,
  compile,
  fixed,
  outline,
  type Project,
  transcript,
  wordList,
} from "../src/index.ts";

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
    expect(outline(p, "p.json")).toContain("word fixes saved: 1");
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

  test("heard again a little later, a fix is still replaced or put back, not doubled", () => {
    const once = fix(talk(), { text: "jemini", clip: "c1", word: "Gemni" });
    const later = said.map((w) => ({ ...w, start: w.start + 0.1, end: w.end + 0.1 }));
    const op = (p: Project, o: Record<string, unknown>) =>
      apply(p, [{ op: "fix_word", clip: "c1", ...o }], () => later).project;
    const twice = op(once, { text: "gemni", word: "Gemini" });
    expect(twice.words).toEqual([{ path: "a.mp4", at: 0.5, word: "Gemini" }]);
    expect(op(twice, { text: "gemini", word: "Jemini" }).words).toBeUndefined();
  });

  test("a fixed word keeps the heard one's opening punctuation, unless it brings its own", () => {
    const read = (heard: string, word: string) =>
      fixed([{ word: heard, start: 0, end: 1 }], [{ path: "a", at: 0, word }], "a")[0]?.word;
    expect(read(" (Jemini),", "Gemini")).toBe(" (Gemini),");
    expect(read(" 'Jemini'", "Gemini")).toBe(" 'Gemini'");
    expect(read(' "Jemini', "[Gemini]")).toBe(" [Gemini]");
    expect(read(" 'cause", "because")).toBe(" because");
  });

  test("a fix reaches every spelling of its source, and is replaced or dropped through any", () => {
    // As the engine hears: a path from the project's folder, one list a file.
    const at = (path: string) => resolve("/p", path);
    const resolved = (path: string) => (at(path) === at("a.mp4") ? said : []);
    const spelt = check({
      version: 1,
      clips: ["a.mp4", "./a.mp4", at("a.mp4")].map((path, i) => ({
        id: `c${i + 1}`,
        path,
        from: 0,
        to: 1.35,
      })),
    });
    const op = (p: Project, o: Record<string, unknown>) =>
      apply(p, [{ op: "fix_word", ...o }], resolved).project;
    const p = op(spelt, { text: "ships", clip: "c1", word: "launches" });
    const read = transcript(p, "/p/p.json", resolved);
    expect(read.match(/launches,/g)).toHaveLength(3);
    const cut = apply(p, [{ op: "cut_words", text: "launches", clip: "c2" }], resolved);
    expect(cut.notes[0]).toStartWith('cut "launches,"');
    const again = op(p, { text: "launches", clip: "c2", word: "sails" });
    expect(again.words).toEqual([{ path: "a.mp4", at: 0.95, word: "sails" }]);
    expect(op(again, { text: "sails", clip: "c3", word: "ships" }).words).toBeUndefined();
  });

  test("clip and at name one word, so all: true is refused", () => {
    expect(() => fix(talk(), { clip: "c1", at: 0.6, all: true, word: "Gemini" })).toThrow(
      "ops[0] (fix_word): all goes with text",
    );
  });

  test("a fixed word holds no caption markup or control characters", () => {
    for (const c of ["{", "}", "<", ">", "*", "\t", "\u0007"])
      expect(() => fix(talk(), { text: "ships", word: `a${c}b` })).toThrow("word can't have");
    for (const c of ["\u2028", "\u2029"])
      expect(() => fix(talk(), { text: "ships", word: `a${c}b` })).toThrow("on one line");
    expect(() => check({ ...talk(), words: [{ path: "a.mp4", at: 1, word: "*x*" }] })).toThrow(
      "words[0].word can't have",
    );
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

test("the word list gives each word's clip and at, which fix_word takes back (#408)", () => {
  // c2 at double speed: its words are half as far into it in the finished video.
  const p = check({ ...talk(), clips: [talk().clips[0], { ...talk().clips[1], speed: 2 }] });
  const lines = wordList(p, "p.json", words).split("\n").slice(1);
  // `at` to four places: it isn't rounded, so the last word's stays inside its clip.
  const four = (l: string) => l.replace(/\t([\d.-]+)\t/, (_, at) => `\t${Number(at).toFixed(4)}\t`);
  expect(lines.map(four)).toEqual([
    "0:00.20\tc1\t0.2000\tToday",
    "0:00.70\tc1\t0.7000\tJemini",
    "0:01.13\tc1\t1.1250\tships,",
    "0:01.40\tc2\t0.0500\tand",
    "0:01.78\tc2\t0.4250\tJemini",
    "0:01.99\tc2\t0.6375\twins.",
  ]);
  // Each line's clip and at name that word and no other, the fix shows in the list.
  for (const line of lines) {
    const [, clip, at] = line.split("\t");
    const q = fix(p, { clip, at: Number(at), word: "X" });
    const now = wordList(q, "p.json", words).split("\n").slice(1);
    const changed = now.filter((l, i) => l !== lines[i]);
    expect(changed).toEqual([now[lines.indexOf(line)] as string]);
    expect(changed[0]).toMatch(/\tX[,.]?$/);
  }
});

test("a listed word's at is the one fix_word takes, the clip's last word too", () => {
  // A word whose middle is just inside the clip's end: rounded, its at would be past it.
  const p = check({
    version: 1,
    clips: [{ id: "c1", path: "a.mp4", from: 0, to: 1.0001, speed: 1.5 }],
  });
  const edge = (path: string) => (path === "a.mp4" ? [{ word: " end", start: 0.9, end: 1.1 }] : []);
  const [, clip, at] = (wordList(p, "p.json", edge).split("\n")[1] ?? "").split("\t");
  const q = apply(p, [{ op: "fix_word", clip, at: Number(at), word: "End" }], edge).project;
  expect(q.words).toEqual([{ path: "a.mp4", at: 0.9, word: "End" }]);
});

test("a J cut's words are listed with the clip whose sound says them, as captions show them", () => {
  // c2's sound starts half a second before its picture, so "ships," is heard over c1 but is c2's.
  const p = check({ ...talk(), clips: [talk().clips[0], { ...talk().clips[1], lead: 0.5 }] });
  const lines = wordList(p, "p.json", words).split("\n").slice(1);
  expect(
    lines.map((l) => {
      const [, c, , w] = l.split("\t");
      return `${c} ${w}`;
    }),
  ).toEqual(["c1 Today", "c1 Jemini", "c2 ships,", "c2 and", "c2 Jemini", "c2 wins."]);
  const [, clip, at] = (lines[2] ?? "").split("\t");
  expect(Number(at)).toBeLessThan(0);
  expect(fix(p, { clip, at: Number(at), word: "sails," }).words).toEqual([
    { path: "a.mp4", at: 0.95, word: "sails," },
  ]);
});

test("relink moves a source and its fixed words together (#608)", () => {
  const p = fix(talk(), { text: "jemini", clip: "c1", word: "Gemini" });
  const moved = apply(p, [{ op: "relink", from: "a.mp4", to: "b.mp4" }]).project;
  expect(moved.clips.map((c) => c.path)).toEqual(["b.mp4", "b.mp4"]);
  expect(moved.words).toEqual([{ path: "b.mp4", at: 0.5, word: "Gemini" }]);
  expect(transcript(moved, "p.json", (path) => (path === "b.mp4" ? said : []))).toContain(
    "Gemini ships",
  );
  expect(() => apply(p, [{ op: "relink", from: "c.mp4", to: "b.mp4" }])).toThrow(
    "ops[0] (relink): nothing in the project names c.mp4",
  );
});

describe("a phrase the dictionary made one word (#885)", () => {
  const word = (w: string, start: number) => ({ word: ` ${w}`, start, end: start + 0.3 });
  const parts = [word("cat", 0.4), word("puck,", 0.8)];
  const apart = [word("open", 0), ...parts, word("now", 1.2)];
  const phrase = { word: " Catppuccin,", start: 0.4, end: 1.1, parts };
  const whole = [word("open", 0), phrase, word("now", 1.2)];
  const read = (p: Project, list: typeof whole) =>
    wordList(p, "p.json", () => list)
      .split("\n")
      .slice(1)
      .map((l) => l.split("\t")[3])
      .join(" ");
  const edit = (p: Project, list: typeof whole, op: Record<string, unknown>) =>
    apply(p, [{ op: "fix_word", ...op }], () => list).project;

  test("a fix on the phrase stays on all of it when its entry is gone", () => {
    const p = edit(talk(), whole, { text: "Catppuccin", word: "Blender" });
    expect(p.words).toEqual([{ path: "a.mp4", at: 0.4, to: 1.1, word: "Blender" }]);
    expect(read(p, whole)).toBe("open Blender, now");
    expect(read(p, apart)).toBe("open Blender, now");
    // Fixed again, it's one fix still; back to what's heard, none, with the entry or without.
    const again = edit(p, whole, { text: "Blender", word: "Krita" });
    expect(again.words).toEqual([{ path: "a.mp4", at: 0.4, to: 1.1, word: "Krita" }]);
    expect(edit(p, whole, { text: "Blender", word: "Catppuccin" }).words).toBeUndefined();
    expect(edit(p, apart, { text: "Blender", word: "cat puck" }).words).toBeUndefined();
  });

  test("a fix on one word made before the entry stays on that word", () => {
    const p = edit(talk(), apart, { text: "cat", word: "bat" });
    expect(p.words).toEqual([{ path: "a.mp4", at: 0.4, word: "bat" }]);
    expect(read(p, whole)).toBe("open bat puck, now");
    expect(edit(p, whole, { text: "bat", word: "cat" }).words).toBeUndefined();
  });

  test("a longer phrase that takes in a fixed one leaves it as it was fixed", () => {
    const p = edit(talk(), whole, { text: "Catppuccin", word: "Blender" });
    const longer = { word: " OpenCat", start: 0, end: 1.1, parts: [word("open", 0), ...parts] };
    expect(read(p, [longer, word("now", 1.2)])).toBe("open Blender, now");
  });

  test("fixing half of a fixed phrase in a clip cut inside it keeps the phrase's fix where it's whole (#1161)", () => {
    const base = edit(talk(), whole, { text: "Catppuccin", word: "Blender" });
    const cut = { id: "c9", path: "a.mp4", from: 0, to: 0.8 };
    const clips = [{ id: "c1", path: "a.mp4", from: 0, to: 10 }, cut];
    const p = check({ ...base, clips });
    const said = (op: Record<string, unknown>) => read(edit(p, whole, op), whole);
    expect(said({ text: "cat", clip: "c9", word: "bat" })).toBe("open Blender, now open bat");
    expect(said({ text: "cat", clip: "c9", word: "cat" })).toBe("open Blender, now open cat");
  });

  test("a name and its half word both fixed: each is named as it changes, and neither is lost (#1165)", () => {
    const early = [word("cat", 0.4), word("puck", 0.75), word("now", 1.2)];
    const name = [
      { word: " Catppuccin", start: 0.4, end: 1.1, parts: early.slice(0, 2) },
      early[2],
    ];
    const list = name as typeof whole;
    const cut = { id: "c9", path: "a.mp4", from: 0, to: 0.8 };
    const clips = [{ id: "c1", path: "a.mp4", from: 0, to: 10 }, cut];
    const named = edit(check({ ...talk(), clips }), list, {
      text: "Catppuccin",
      clip: "c1",
      word: "Blender",
    });
    const both = edit(named, list, { text: "cat", clip: "c9", word: "bat" });
    const titles = (a: Project, b: Project) => changes(a, b).map((c) => c.text);
    const half = edit(both, list, { text: "bat", clip: "c9", word: "cat" });
    expect(titles(both, half)).toEqual(['"bat" reads as heard again']);
    const renamed = edit(both, list, { text: "Blender", clip: "c1", word: "Krita" });
    expect(read(renamed, list)).toBe("Krita now bat");
    // The name back to what's heard: c9 keeps its word.
    const heard = edit(both, list, { text: "Blender", clip: "c1", word: "Catppuccin" });
    expect(read(heard, list)).toBe("Catppuccin now bat");
  });

  test("a fix's end is checked, and a change of it alone is a change", () => {
    const p = edit(talk(), whole, { text: "Catppuccin", word: "Blender" });
    expect(() => check({ ...p, words: [{ path: "a.mp4", at: 1, to: 0.5, word: "x" }] })).toThrow(
      "words[0].to",
    );
    expect(check(structuredClone(p)).words).toEqual(p.words);
  });
});
