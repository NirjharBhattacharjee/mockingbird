import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withStore } from "../src/transcript/dictionary.ts";
import { spellers } from "../src/transcript/transcribe.ts";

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
