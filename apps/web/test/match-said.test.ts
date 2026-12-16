import { expect, test } from "bun:test";
import type { Matched } from "@mockingbird/wire";
import { said } from "../src/components/colour/match.tsx";

const words = { sw: 1, zones: "", skin: "", palette: "" } as unknown as Matched["before"];

test("the Match panel says what the match left out, and no confidence when it estimated none (#574)", () => {
  const m = {
    grade: {},
    residual: 0,
    confidence: {},
    checks: {},
    notes: ["Tone not matched: the reference reads as log and the other as Rec.709."],
    before: { ...words, sw: 10 },
    after: { ...words, sw: 5 },
  } as unknown as Matched;
  expect(said(m)).toEqual([
    "50% closer to the reference",
    "All of it is in the settings",
    "Tone not matched: the reference reads as log and the other as Rec.709.",
  ]);
});
