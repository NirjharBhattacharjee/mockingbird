import { expect, test } from "bun:test";
import { footage, footageStats } from "../src/footage.ts";
import { asLog, CASES, degrade, pristine } from "./scenes.ts";

const kind = (s: Parameters<typeof footageStats>[0]) => footage(footageStats(s)).kind;

test("Rec.709 scenes read as display, every defect included (#577)", () => {
  const base = pristine();
  expect(kind(base)).toBe("display");
  for (const [name, d] of Object.entries(CASES))
    expect([name, kind(degrade(base, d))]).toEqual([name, "display"]);
});

// 19 scenes through a log curve, pure CPU: 2.8 s alone, over 20 s at a load over 100 (#615, #1136).
test("the same scene recorded in each camera's log reads as log, or ambiguous when dark (#577)", () => {
  const base = pristine();
  // At grey and over it, every curve but Canon Log 3 reads as log. With
  // color-grade-ai's black threshold (0.06) S-Log3 read as display from grey up.
  for (const input of ["slog3", "vlog", "logc3", "applelog"] as const)
    for (const stops of [0, 1, 2])
      expect([input, stops, kind(asLog(base, input, stops))]).toEqual([input, stops, "log"]);
  expect(kind(asLog(base, "clog3", 0))).toBe("ambiguous");
  expect(kind(asLog(base, "clog3", 1))).toBe("log");
  // Two stops under, log looks like a flat Rec.709 grade: never called display.
  for (const input of ["slog3", "vlog", "clog3", "logc3", "applelog"] as const)
    expect(kind(asLog(base, input, -2))).toBe("ambiguous");
}, 60_000);

test("a flat Rec.709 grade is never called log: the median stays where it was in its range (#577)", () => {
  const flat = degrade(pristine(), { saturation: 0.4, lift: 0.1, highlight: 0.7 });
  const f = footage(footageStats(flat));
  expect(f.kind).toBe("ambiguous");
  expect(f.stats.position).toBeCloseTo(0.446, 2);
  expect(f.signs.join(", ")).toContain("blacks lifted to");
});
