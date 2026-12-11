import { describe, expect, test } from "bun:test";
import { apply, check, type Project } from "../src/index.ts";

// "to um show" in a.mp4: "um" is said 2.0-2.3, 0.4 s after "to" and 0.6 s before "show".
const said = [
  { word: " to", start: 1.5, end: 1.6 },
  { word: " um", start: 2.0, end: 2.3 },
  { word: " show", start: 2.9, end: 3.1 },
];
const words = () => said;
const project = (): Project =>
  check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 0, to: 10 }] });
const spans = (p: Project) => p.clips.map(({ id, from, to }) => [id, from, to]);
const cut = (op: object, gaps?: () => { from: number; to: number }[]) =>
  apply(project(), [{ op: "cut_words", text: "um", ...op }], words, gaps);
// The pauses either side of "um", as silencedetect would find them.
const pauses = () => [
  { from: 1.6, to: 1.95 },
  { from: 2.35, to: 2.85 },
];

describe("cut_words margin and snap (#346)", () => {
  test("margin sets how far into each pause the cut lands, 0.2 s by default", () => {
    expect(spans(cut({}).project)).toEqual([
      ["c1", 0, 1.8],
      ["c2", 2.7, 10],
    ]);
    expect(spans(cut({ margin: 0.05 }).project)).toEqual([
      ["c1", 0, 1.65],
      ["c2", 2.85, 10],
    ]);
    // No margin: the cut is the pause itself, up to the next word.
    expect(spans(cut({ margin: 0 }).project)).toEqual([
      ["c1", 0, 1.6],
      ["c2", 2.9, 10],
    ]);
  });

  test("margin and snap are checked", () => {
    expect(() => cut({ margin: 1.5 })).toThrow("margin must be a number from 0 to 1");
    expect(() => cut({ margin: -0.1 })).toThrow("margin must be a number from 0 to 1");
    expect(() => cut({ snap: 3 })).toThrow("snap must be a number from 0 to 2");
    expect(() => cut({ snap: "wide" })).toThrow("snap must be a number from 0 to 2");
  });

  test("margin also sets where the cut lands inside a measured pause", () => {
    expect(spans(cut({}, pauses).project)).toEqual([
      ["c1", 0, 1.775],
      ["c2", 2.65, 10],
    ]);
    expect(spans(cut({ margin: 0.05 }, pauses).project)).toEqual([
      ["c1", 0, 1.65],
      ["c2", 2.8, 10],
    ]);
  });

  test("an edge with no pause within snap says it kept Whisper's time", () => {
    const quiet = cut({}, pauses);
    expect(quiet.notes).toEqual(['cut "um" (1 word, 0.88 s)']);
    // Pauses 3 s away: both edges fall back to Whisper's words.
    const far = cut({}, () => [{ from: 6, to: 6.5 }]);
    expect(spans(far.project)).toEqual(spans(cut({}).project));
    expect(far.notes).toHaveLength(2);
    expect(far.notes[1]).toContain("no usable silence within 0.6 s of its start and end");
    // The first pause's middle is 0.025 s from where Whisper put the edge: too far for 0.01 s.
    const narrow = cut({ snap: 0.01 }, pauses);
    expect(narrow.notes[1]).toContain("within 0.01 s of its start,");
    expect(spans(narrow.project)).toEqual([
      ["c1", 0, 1.8],
      ["c2", 2.65, 10],
    ]);
  });

  test("snap 0 turns snapping off without a note, and no pause data is no note", () => {
    const off = cut({ snap: 0 }, pauses);
    expect(spans(off.project)).toEqual(spans(cut({}).project));
    expect(off.notes).toHaveLength(1);
    expect(cut({}).notes).toHaveLength(1);
  });

  test("two edges in one pause say they kept Whisper's times", () => {
    const { notes } = cut({}, () => [{ from: 1.6, to: 2.9 }]);
    expect(notes[1]).toContain("of its start and end");
  });
});
