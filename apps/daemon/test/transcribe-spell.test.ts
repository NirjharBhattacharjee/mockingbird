import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { correctionsFor, namesFor } from "@mockingbird/store";
import { withStore } from "../src/transcript/dictionary.ts";
import { spellers, spellRun } from "../src/transcript/spell.ts";

test("the dictionary is read from data.db once, however many sources are spelled (#334)", () => {
  const home = mkdtempSync(join(tmpdir(), "mb-spell-"));
  const saved = process.env.MOCKINGBIRD_HOME;
  process.env.MOCKINGBIRD_HOME = home;
  try {
    withStore(
      (s) =>
        s.addTerms([{ term: "Catppuccin", heard: "cat puck" }, { term: "Nirjhar Bhattacharjee" }]),
      home,
    );
    const spellerFor = spellers(() => {});
    // Gone from disk: later sources must not need it.
    rmSync(join(home, "data.db"));
    expect(spellerFor("en")("cat puck")).toBe("Catppuccin");
    expect(spellerFor("en")("Nurj Harbada Charjee")).toBe("Nirjhar Bhattacharjee");
    // Names by sound are English only; the corrections apply in every language.
    expect(spellerFor("bn")("cat puck")).toBe("Catppuccin");
    expect(spellerFor("bn")("Nurj Harbada Charjee")).toBe("Nurj Harbada Charjee");
  } finally {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(home, { recursive: true, force: true });
  }
});

describe("a run of timed words is spelled as a line is (#885)", () => {
  const entries = [
    { term: "Catppuccin", heard: "cat puck" },
    { term: "TheSoftware", heard: "the software" },
    { term: "Gemini Pro", heard: "geminipro" },
    { term: "Nirjhar Bhattacharjee" },
    { term: "ক্যাটপুচিন", heard: "ক্যাট পুচিন" },
    { term: "कैटपुचिन", heard: "कैट पुचिन" },
  ];
  const [corrections, names] = [correctionsFor(entries), namesFor(entries)];
  const en = (text: string) => names(corrections(text));
  /** Each word 0.3 s long, 0.1 s after the one before it. */
  const said = (text: string) =>
    text.split(" ").map((word, i) => ({ word, start: i * 0.4, end: i * 0.4 + 0.3 }));
  const spelled = (words: ReturnType<typeof said>, spell = en) =>
    spellRun(words, spell, ["start", "end", 1]).map((w) => [w.word, w.start, w.end]);
  const ms = (n: number) => expect.closeTo(n, 6);

  test("a phrase takes its first word's start and its last one's end", () => {
    expect(spelled(said("the cat puck, theme by Nurj Harbada Charjee. Hi"))).toEqual([
      ["the", 0, 0.3],
      ["Catppuccin,", ms(0.4), ms(1.1)],
      ["theme", ms(1.2), ms(1.5)],
      ["by", ms(1.6), ms(1.9)],
      ["Nirjhar Bhattacharjee.", ms(2), ms(3.1)],
      ["Hi", ms(3.2), ms(3.5)],
    ]);
    expect(spelled(said("we open the software")).at(-1)).toEqual(["TheSoftware", ms(0.8), ms(1.5)]);
  });

  test("the same text as the line, whatever is around the phrase", () => {
    for (const text of [
      "cat puck",
      "cat puck cat puck",
      "and the Cat Puck the software geminipro Nurj Harbada Charjee",
      "the cat pucker is Richard and nothing changes here at all now",
    ])
      expect(
        spelled(said(text))
          .map(([w]) => w)
          .join(" "),
      ).toBe(en(text));
  });

  test("a name heard as many words as it has keeps each word's own time", () => {
    expect(spelled(said("by Nirjhar Batacharji now"))).toEqual([
      ["by", 0, 0.3],
      ["Nirjhar", ms(0.4), ms(0.7)],
      ["Bhattacharjee", ms(0.8), ms(1.1)],
      ["now", ms(1.2), ms(1.5)],
    ]);
  });

  test("Bangla and Hindi phrases, with the corrections alone", () => {
    expect(spelled(said("এটা ক্যাট পুচিন থিম"), corrections)[1]).toEqual(["ক্যাটপুচিন", ms(0.4), ms(1.1)]);
    expect(spelled(said("यह कैट पुचिन। है"), corrections)[1]).toEqual(["कैटपुचिन।", ms(0.4), ms(1.1)]);
  });

  test("words with a long pause between them aren't one phrase", () => {
    const [cat, puck] = said("cat puck") as [{ word: string; start: number; end: number }, never];
    const late = { word: "puck", start: 9, end: 9.3 };
    expect(spelled([cat, late])).toHaveLength(2);
    expect(spelled([cat, puck])).toHaveLength(1);
  });

  test("the words it's given stay as heard, and go with the phrase as its parts", () => {
    const words = said("cat puck");
    const [phrase] = spellRun(words, en, ["start", "end", 1]);
    expect(phrase?.parts?.map((w) => w.word)).toEqual(["cat", "puck"]);
    expect(words).toEqual(said("cat puck"));
    expect(spellRun([], en, ["start", "end", 1])).toEqual([]);
    // More words than the spaces have digits for: the 9th, 65th and 513th are found too.
    const many = said(Array.from({ length: 600 }, () => "so").join(" "));
    for (const i of [8, 64, 512]) {
      const run = many.map((w, k) => ({
        ...w,
        word: k === i ? "cat" : k === i + 1 ? "puck" : "so",
      }));
      const out = spellRun(run, en, ["start", "end", 1]);
      expect(out).toHaveLength(599);
      expect(out[i]).toMatchObject({ word: "Catppuccin", start: run[i]?.start });
    }
  });
});
