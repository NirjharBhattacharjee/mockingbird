import { expect, test } from "bun:test";
import { effectFilters, masked } from "../src/effects/filters.ts";
import { unmaskSubjects } from "../src/effects/subject.ts";

test("a sound-only pass keeps a subject-masked reverse's sound, without the matte (#292)", () => {
  const effects = unmaskSubjects([{ name: "reverse", mask: { shape: "subject" } }]);
  expect(effectFilters(effects).audio).toBe("areverse");
  // Nothing left for the graph to read a matte for.
  expect(masked(effects)).toBe(false);
});
