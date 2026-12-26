import { describe, expect, test } from "bun:test";
import { apply, check, compile, type Project, type Word } from "../src/index.ts";
import { talk, words as talkWords } from "./talk.ts";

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

  test("a cut_words or fix_word with nothing quoted says how to quote it (#973)", () => {
    expect(() => cut({ text: undefined })).toThrow(/give text.*or from and to.*margin.*snap/);
    expect(() => cut({ text: undefined, from: "um" })).toThrow("give text");
    const fix = { op: "fix_word", word: "am", clip: "c1" };
    expect(() => apply(project(), [fix], words)).toThrow(/give text.*or clip and at, the seconds/);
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

describe("cut_words", () => {
  const words = talkWords;
  test("cuts a word from the middle of a clip, a margin into the pauses either side", () => {
    const { project, notes } = apply(talk(), [{ op: "cut_words", text: "um" }], words);
    // After "to" (1.6) + 0.2, and 0.2 before "show" (2.9).
    expect(spans(project)).toEqual([
      ["c1", 0, 1.8],
      ["c2", 2.7, 10],
    ]);
    expect(notes).toEqual(['cut "um" (1 word, 0.90 s)']);
    // The text on "show" stays on it: 3 s in the source, 0.9 s earlier in the finished video.
    expect(compile(project, "/").texts[0]).toMatchObject({ from: 2.1, to: 2.6 });
  });

  test("cuts at a clip's edge with a trim, and a run of words across clips", () => {
    const first = apply(talk(), [{ op: "cut_words", text: "So, TODAY" }], words).project;
    // Up to just before "I" starts: no margin fits in a 0.1 s gap.
    expect(spans(first)).toEqual([["c1", 1.1, 10]]);
    const across = apply(
      talk(),
      [
        { op: "cut_words", text: "um" },
        { op: "cut_words", from: "want to", to: "show you" },
      ],
      words,
    ).project;
    // From where "want" starts: "I" ends 0.05 s before it, too close for a margin.
    expect(spans(across)).toEqual([
      ["c1", 0, 1.35],
      ["c2", 3.3, 10],
    ]);
  });

  test("cut edges move into the measured silences, where Whisper's times are off", () => {
    // The talk at 0:25 (#160): Whisper heard "pretty generic generic" about
    // 0.4 s late; silencedetect found the pauses either side of the first "generic".
    const late: Word[] = [
      { word: " pretty", start: 24.62, end: 25.1 },
      { word: " generic", start: 25.1, end: 25.27 },
      { word: " generic", start: 25.76, end: 26.5 },
      { word: " output", start: 26.5, end: 27.13 },
    ];
    const gaps = () => [
      { from: 24.72, to: 24.86 },
      { from: 24.92, to: 25.0 },
      { from: 25.64, to: 25.85 },
      { from: 25.97, to: 26.09 },
      { from: 26.19, to: 27.04 },
    ];
    const p = check({ version: 1, clips: [{ id: "c1", path: "t.mp4", from: 20, to: 30 }] });
    const ops = [{ op: "cut_words", from: "generic generic", to: "generic" }];
    // Whisper alone would cut 25.1-25.56, through the middle of the word.
    expect(spans(apply(p, ops, () => late).project)).toEqual([
      ["c1", 20, 25.1],
      ["c2", 25.56, 30],
    ]);
    // From the middle of the silence after "pretty" to 0.2 s before the next "generic" starts.
    expect(spans(apply(p, ops, () => late, gaps).project)).toEqual([
      ["c1", 20, 24.96],
      ["c2", 25.745, 30],
    ]);
  });

  test("a phrase said twice needs more words, its clip, or all", () => {
    expect(() => apply(talk(), [{ op: "cut_words", text: "you" }], words)).toThrow(
      '"you" is said 2 times (in c1, c1)',
    );
    const { project, notes } = apply(talk(), [{ op: "cut_words", text: "you", all: true }], words);
    expect(project.clips).toHaveLength(3);
    expect(notes).toHaveLength(2);
    // Whisper's curly apostrophe matches a typed straight one.
    const curly = () => [
      { word: " I’m", start: 1, end: 1.2 },
      { word: " here", start: 3, end: 3.2 },
    ];
    expect(spans(apply(talk(), [{ op: "cut_words", text: "i'm" }], curly).project)).toEqual([
      ["c1", 2.8, 10],
    ]);
    expect(() => apply(talk(), [{ op: "cut_words", text: "nope" }], words)).toThrow(
      "isn't said in the cut",
    );
    expect(() => apply(talk(), [{ op: "cut_words", text: "um" }])).toThrow("only the engine has");
  });

  test("all: true in one clip follows it when a cut splits it (#235)", () => {
    const { project, notes } = apply(
      talk(),
      [{ op: "cut_words", text: "you", clip: "c1", all: true }],
      words,
    );
    // The second "you" is in the clip the first cut split off.
    expect(project.clips).toHaveLength(3);
    expect(notes).toHaveLength(2);
  });

  test("a dictionary correction of one word into two can be quoted (#235)", () => {
    const fixed = () => [
      { word: " try", start: 1, end: 1.2 },
      { word: " Gemini Pro", start: 1.3, end: 1.8 },
      { word: " today", start: 3, end: 3.3 },
    ];
    const p = check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 0, to: 10 }] });
    expect(spans(apply(p, [{ op: "cut_words", text: "gemini pro" }], fixed).project)).toEqual([
      ["c1", 0, 1.3],
      ["c2", 2.8, 10],
    ]);
    // Half of it isn't a word of the cut.
    expect(() => apply(p, [{ op: "cut_words", text: "gemini" }], fixed)).toThrow(
      '"gemini" is part of "Gemini Pro" in c1, which is cut or fixed whole',
    );
  });

  test("a quote over a name's edge, or ending inside it, says which name it is part of (#1161)", () => {
    const word = (w: string, start: number) => ({ word: ` ${w}`, start, end: start + 0.3 });
    const [cat, puck] = [word("cat", 0.4), word("puck", 0.8)];
    const name = { word: " Blender", start: 0.4, end: 1.1, parts: [cat, puck] };
    const heard = () => [word("open", 0), name, word("by", 1.2)];
    const p = check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 0, to: 10 }] });
    for (const [op, how] of [
      [{ text: "puck by" }, "runs into"],
      [{ text: "open cat" }, "runs into"],
      [{ from: "open", to: "cat" }, "is part of"],
    ] as const) {
      expect(() => apply(p, [{ op: "cut_words", ...op }], heard)).toThrow(
        `${how} "Blender" in c1, which is cut or fixed whole`,
      );
    }
    expect(() => apply(p, [{ op: "cut_words", text: "puck open" }], heard)).toThrow("isn't said");
  });

  test("two edges in one long silence keep Whisper's times, not a stretch of the silence (#235)", () => {
    const heard = () => [
      { word: " a", start: 1.0, end: 1.2 },
      { word: " um", start: 1.3, end: 1.5 },
      { word: " b", start: 2.5, end: 2.7 },
    ];
    const gaps = () => [{ from: 1.2, to: 2.4 }];
    const p = check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 0, to: 10 }] });
    // Snapped, both edges would land in the silence, at 1.4 and 2.2: past the word.
    expect(spans(apply(p, [{ op: "cut_words", text: "um" }], heard, gaps).project)).toEqual([
      ["c1", 0, 1.3],
      ["c2", 2.3, 10],
    ]);
  });

  test("cutting a whole clip's words removes it with what's on it", () => {
    const p = check({
      version: 1,
      clips: [
        { id: "c1", path: "a.mp4", from: 4.8, to: 6 },
        { id: "c2", path: "a.mp4", from: 0, to: 4 },
      ],
      texts: [{ id: "t1", text: "x", clip: "c1", from: 0, to: 1 }],
    });
    const { project, notes } = apply(p, [{ op: "cut_words", text: "then you go on" }], words);
    expect(spans(project)).toEqual([["c2", 0, 4]]);
    expect(notes[0]).toBe("removed t1 with c1");
  });
});
