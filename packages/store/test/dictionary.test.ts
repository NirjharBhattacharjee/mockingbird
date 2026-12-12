import { describe, expect, test } from "bun:test";
import {
  applyCorrections,
  correctionsFor,
  correctNames,
  namesFor,
  parseDictionary,
} from "../src/index.ts";

describe("parseDictionary", () => {
  test("reads one term per line", () => {
    expect(parseDictionary("Nirjhar Bhattacharjee\nCatppuccin\n")).toEqual([
      { term: "Nirjhar Bhattacharjee" },
      { term: "Catppuccin" },
    ]);
  });

  test("ignores blank lines and comments", () => {
    expect(parseDictionary("# a note\n\n  Ollama  # trailing note\n")).toEqual([
      { term: "Ollama" },
    ]);
  });

  test("reads a hint in brackets", () => {
    expect(parseDictionary("Catppuccin (a colour theme)")).toEqual([
      { term: "Catppuccin", hint: "a colour theme" },
    ]);
  });

  test("reads what it hears => what to write", () => {
    expect(parseDictionary("cat puck => Catppuccin")).toEqual([
      { term: "Catppuccin", heard: "cat puck" },
    ]);
  });

  test("a line with no term is skipped", () => {
    expect(parseDictionary("   \n=> nothing heard\n")).toEqual([{ term: "nothing heard" }]);
  });
});

describe("applyCorrections", () => {
  const dictionary = parseDictionary("cat puck => Catppuccin\nNerj Herbata Chargy => Nirjhar");

  test("rewrites what Whisper keeps mishearing", () => {
    expect(applyCorrections("I use cat puck theming.", dictionary)).toBe(
      "I use Catppuccin theming.",
    );
    expect(applyCorrections("Hi, I'm Nerj Herbata Chargy.", dictionary)).toBe("Hi, I'm Nirjhar.");
  });

  test("writes a term literally, even with $ in it", () => {
    const money = parseDictionary("dollar amp => $&\ntwo dollars => $$1");
    expect(applyCorrections("say dollar amp and two dollars", money)).toBe("say $& and $$1");
  });

  test("ignores case but keeps word boundaries", () => {
    expect(applyCorrections("CAT PUCK is nice", dictionary)).toBe("Catppuccin is nice");
    expect(applyCorrections("the cat pucker", dictionary)).toBe("the cat pucker");
  });

  test("rewrites Bangla, whole words only (#362)", () => {
    const bangla = parseDictionary("কাজ => কাজল");
    expect(applyCorrections("আমি কাজ করি।", bangla)).toBe("আমি কাজল করি।");
    // A vowel sign or another letter joined on makes it a different word.
    expect(applyCorrections("কাজে অকাজ", bangla)).toBe("কাজে অকাজ");
  });

  test("an accented letter is part of its word, typed either way (#362)", () => {
    const cafe = parseDictionary("caf => X");
    expect(applyCorrections("caf\u00e9 au lait", cafe)).toBe("caf\u00e9 au lait");
    expect(applyCorrections("cafe\u0301 au lait", cafe)).toBe("caf\u00e9 au lait");
  });

  test("leaves text alone without corrections", () => {
    expect(applyCorrections("Hello there.", [{ term: "Ollama" }])).toBe("Hello there.");
  });
});

describe("correctNames", () => {
  const dictionary = parseDictionary(
    "Nirjhar Bhattacharjee\nXiaoming Zhao\nAishwarya Venkatesan\nCatppuccin\nMockingbird\nSiddharth Mukherjee",
  );

  test("fixes a name Whisper spelled by ear", () => {
    // Every one of these came out of whisper-server in this repo's benchmarks.
    expect(correctNames("I spoke with Nurj Harbada Charjee today.", dictionary)).toBe(
      "I spoke with Nirjhar Bhattacharjee today.",
    );
    expect(correctNames("my name is Nerj Herbata Chargy", dictionary)).toBe(
      "my name is Nirjhar Bhattacharjee",
    );
    expect(correctNames("Aishwarya Venkatasan is here", dictionary)).toBe(
      "Aishwarya Venkatesan is here",
    );
    expect(correctNames("and Zaya Mingjiao replied", dictionary)).toBe("and Xiaoming Zhao replied");
  });

  test("joins up a name heard as several words", () => {
    expect(correctNames("Mocking bird is the app", dictionary)).toBe("Mockingbird is the app");
    // The name is restored; a leftover filler word can survive next to it.
    expect(correctNames("with cat pucks in theming", dictionary)).toBe(
      "with Catppuccin in theming",
    );
  });

  test("keeps the punctuation that followed the name", () => {
    expect(correctNames("Hello Nurj Harbada Charjee, how are you?", dictionary)).toBe(
      "Hello Nirjhar Bhattacharjee, how are you?",
    );
  });

  test("doesn't swallow the words around a name", () => {
    expect(correctNames("and Siddharth Mukherjee today", dictionary)).toBe(
      "and Siddharth Mukherjee today",
    );
    // Short words in front of a term add nothing to its sound, so they stay (#505).
    expect(correctNames("I use Catppuccin daily", dictionary)).toBe("I use Catppuccin daily");
    expect(correctNames("I use cat puck daily", dictionary)).toBe("I use Catppuccin daily");
  });

  test("keeps a term's soundless first or last word once", () => {
    const names = parseDictionary("Eau Claire\nAya Nakamura\nSocket IO\nSiddharth Mukherjee");
    for (const sentence of [
      "we went to Eau Claire today",
      "Aya Nakamura sings",
      "Socket IO works",
      "Siddharth Mukherjee spoke",
    ]) {
      expect(correctNames(sentence, names)).toBe(sentence);
    }
    expect(correctNames("Socket Io works", names)).toBe("Socket IO works");
    expect(correctNames("cat puck in is nice", dictionary)).toBe("Catppuccin is nice");
  });

  test("leaves ordinary words that merely rhyme alone", () => {
    for (const sentence of [
      "The llama and the cat sat on a mat.",
      "We can categorise the puck later.",
      "I met Richard yesterday and we ate pasta.",
      "Send it to Sid and Ash tomorrow.",
    ]) {
      expect(correctNames(sentence, dictionary)).toBe(sentence);
    }
  });

  test("does nothing without a dictionary", () => {
    expect(correctNames("Nurj Harbada Charjee", [])).toBe("Nurj Harbada Charjee");
  });

  test("matches a name in a script with no sound by its letters (#362)", () => {
    const bangla = parseDictionary("নেহাল");
    expect(correctNames("আমার নাম নেহল।", bangla)).toBe("আমার নাম নেহাল।");
    // The vowel sign that ends a word isn't punctuation to put back after the name.
    expect(correctNames("সে হলো নিহালী", parseDictionary("নিহালি"))).toBe("সে হলো নিহালি");
    expect(correctNames("আমি কাজ করি", bangla)).toBe("আমি কাজ করি");
  });
});

describe("one compiled dictionary for many words (#334)", () => {
  const dictionary = parseDictionary(
    "cat puck => Catppuccin\nNerj Herbata Chargy => Nirjhar\nNirjhar Bhattacharjee\nCatppuccin\nনেহাল",
  );
  const heard = "I use cat puck with Nurj Harbada Charjee, and Nerj Herbata Chargy. আমার নাম নেহল।";

  test("fixes the same text as the per-call functions, word by word and on every call", () => {
    const fix = correctionsFor(dictionary);
    const names = namesFor(dictionary);
    const spell = (text: string) => names(fix(text));
    const expected = correctNames(applyCorrections(heard, dictionary), dictionary);
    expect(expected).toBe("I use Catppuccin with Nirjhar Bhattacharjee, and Nirjhar. আমার নাম নেহাল।");
    // The patterns carry the /g flag: a second use must not start where the first stopped.
    expect(spell(heard)).toBe(expected);
    expect(spell(heard)).toBe(expected);
    // Words one at a time, as a words call spells them: the corrections still apply.
    expect(fix("cat puck")).toBe("Catppuccin");
    expect(fix("cat puck")).toBe("Catppuccin");
    expect(names("Nurj Harbada Charjee")).toBe("Nirjhar Bhattacharjee");
    expect(names("hello")).toBe("hello");
  });

  test("an empty dictionary leaves text alone", () => {
    expect(correctionsFor([])("cat puck")).toBe("cat puck");
    expect(namesFor([])("Nurj Harbada Charjee")).toBe("Nurj Harbada Charjee");
  });
});
