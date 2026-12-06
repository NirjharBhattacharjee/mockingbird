import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  apply,
  check,
  compile,
  edit,
  framing,
  lookGate,
  outline,
  type Project,
  transcript,
  type Word,
  wanted,
} from "../src/index.ts";

/** A path as compile resolves it on this OS: "/p/a.wav" is D:\p\a.wav on Windows. */
const native = (path: string) => resolve(path);

const base = (): Project =>
  check({
    version: 1,
    size: "1080x1920",
    clips: [
      { id: "c1", path: "talk.mp4", from: 10, to: 16 },
      { id: "c2", path: "/abs/take2.mov", from: 3, to: 7, zoom: 1.2 },
    ],
    texts: [
      { id: "t1", text: "Title", clip: "c1", from: 0, to: 2, y: 0.2 },
      { id: "t2", text: "Later", clip: "c1", from: 4, to: 5 },
    ],
    inserts: [{ id: "b1", path: "broll.jpg", clip: "c2", from: 1, to: 3 }],
    audio: [{ id: "a1", path: "music.m4a", at: 0, volume: 0.15, loop: true, duck: true }],
  });

describe("check", () => {
  test("names a misspelt field instead of ignoring it", () => {
    expect(() =>
      check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 0, to: 1, zoomz: 2 }] }),
    ).toThrow("clips[0] has no zoomz");
  });

  test("refuses a clip that ends before it starts, a duplicate id, and an attachment to no clip", () => {
    expect(() => check({ version: 1, clips: [{ id: "c1", path: "a", from: 2, to: 1 }] })).toThrow(
      "from < to",
    );
    expect(() =>
      check({
        version: 1,
        clips: [{ id: "x", path: "a", from: 0, to: 1 }],
        texts: [{ id: "x", text: "hi", from: 0, to: 1 }],
      }),
    ).toThrow("Two items have the id x");
    expect(() =>
      check({ version: 1, texts: [{ id: "t1", text: "hi", clip: "c9", from: 0, to: 1 }] }),
    ).toThrow("t1 is on clip c9");
  });

  test("a split's size can only be the 1080x1920 it comes out at", () => {
    const split = { top: { x: 0, y: 0, w: 1, h: 0.5 }, bottom: { x: 0, y: 0.5, w: 1, h: 0.5 } };
    expect(() => check({ version: 1, split, size: "1920x1080" })).toThrow(
      "always comes out 1080x1920",
    );
    expect(check({ version: 1, split, size: "1080x1920" }).size).toBe("1080x1920");
  });

  test("takes only an even WIDTHxHEIGHT", () => {
    expect(() => check({ version: 1, size: "1081x1920" })).toThrow("size must be");
    expect(check({ version: 1, size: "1920x1080" }).size).toBe("1920x1080");
  });
});

describe("apply", () => {
  test("removing a clip closes the cut and takes what's on it", () => {
    const { project, notes } = apply(base(), [{ op: "remove", id: "c1" }]);
    expect(project.clips.map((c) => c.id)).toEqual(["c2"]);
    expect(project.texts).toEqual([]);
    expect(notes).toEqual(["removed t1, t2 with c1"]);
    // b1 was 1 s into c2, which now starts the video.
    expect(compile(project, "/p").inserts[0]).toEqual({
      path: native("/p/broll.jpg"),
      from: 1,
      to: 3,
    });
  });

  test("split moves what starts in the second half onto the new clip", () => {
    const { project } = apply(base(), [{ op: "split", id: "c1", at: 13 }]);
    expect(project.clips.map(({ id, from, to }) => [id, from, to])).toEqual([
      ["c1", 10, 13],
      ["c3", 13, 16],
      ["c2", 3, 7],
    ]);
    expect(project.texts.map(({ id, clip, from, to }) => [id, clip, from, to])).toEqual([
      ["t1", "c1", 0, 2],
      ["t2", "c3", 1, 2],
    ]);
    // Same place in the finished video as before the split.
    expect(compile(project, "/p").texts.map((t) => [t.from, t.to])).toEqual([
      [0, 2],
      [4, 5],
    ]);
  });

  test("a trim off a clip's start keeps what's on it on the same picture, and drops what was cut", () => {
    const { project, notes } = apply(base(), [{ op: "trim", id: "c1", from: 12.5 }]);
    expect(project.clips[0]).toMatchObject({ from: 12.5, to: 16 });
    expect(project.texts.map(({ id, from, to }) => [id, from, to])).toEqual([["t2", 1.5, 2.5]]);
    expect(notes).toEqual(["removed t1: what they were on was cut"]);
  });

  test("a trim into a tracked insert takes the start of its path too (#200)", () => {
    const box = {
      x: 0,
      y: 0,
      w: 0.2,
      h: 0.2,
      path: [
        { at: 0, x: 0, y: 0.5 },
        { at: 4, x: 0.8, y: 0.5 },
      ],
    };
    const { project } = apply(base(), [
      { op: "add", type: "insert", path: "t.png", clip: "c1", from: 0, to: 4, box },
      { op: "trim", id: "c1", from: 12 },
    ]);
    const moved = project.inserts.find((i) => i.path === "t.png");
    expect(moved).toMatchObject({ from: 0, to: 2 });
    expect(moved?.box?.path).toEqual([
      { at: 0, x: 0.4, y: 0.5 },
      { at: 2, x: 0.8, y: 0.5 },
    ]);
  });

  test("a trim off a clip's end drops what was on the part cut away", () => {
    const { project, notes } = apply(base(), [{ op: "trim", id: "c1", to: 13 }]);
    // t2 was 4 s into c1, which is now 3 s long; t1 (0-2 s) stays.
    expect(project.texts.map((t) => t.id)).toEqual(["t1"]);
    expect(notes).toEqual(["removed t2: what they were on was cut"]);
  });

  test("move, add at an index, and set; a null clears a field", () => {
    const { project } = apply(base(), [
      { op: "move", id: "c2", index: 0 },
      { op: "add", type: "clip", path: "intro.mp4", from: 0, to: 1, index: 0 },
      { op: "set", id: "c2", zoom: null, focus: { x: 0.3, y: 0.5 } },
      { op: "set", captions: { perCue: 2 }, size: "1920x1080" },
      { op: "add", type: "audio", path: "whoosh.wav", clip: "c1", at: 0 },
    ]);
    expect(project.clips.map((c) => c.id)).toEqual(["c3", "c2", "c1"]);
    expect(project.clips[1]).toEqual({
      id: "c2",
      path: "/abs/take2.mov",
      from: 3,
      to: 7,
      focus: { x: 0.3, y: 0.5 },
    });
    expect(project.size).toBe("1920x1080");
    expect(project.captions).toEqual({ perCue: 2 });
    // The whoosh lands where c1 now starts: after the 1 s intro and c2's 4 s.
    expect(compile(project, "/p").sounds.at(-1)).toMatchObject({
      path: native("/p/whoosh.wav"),
      at: 5,
    });
  });

  test("all or nothing: a bad op names itself and leaves the project as it was", () => {
    const before = base();
    expect(() =>
      apply(before, [
        { op: "remove", id: "c1" },
        { op: "split", id: "c2", at: 99 },
      ]),
    ).toThrow("ops[1] (split)");
    expect(before.clips).toHaveLength(2);
    expect(() => apply(before, [{ op: "set", id: "c1", zoom: 9 }])).toThrow("clips[0].zoom");
    expect(() => apply(before, [{ op: "fly" }])).toThrow("op must be one of");
  });

  test("the captions' style is checked and kept as written", () => {
    const style = { preset: "creator", active: "#39E508" };
    const { project } = apply(base(), [{ op: "set", captions: { style } }]);
    expect(project.captions).toEqual({ style });
    expect(() => apply(base(), [{ op: "set", captions: { style: "loud" } }])).toThrow(
      'captions.style: no preset "loud"',
    );
  });
});

describe("compile and outline", () => {
  test("times everything in the finished video", () => {
    const c = compile(base(), "/proj");
    expect(c.clips.map((x) => x.path)).toEqual([
      native("/proj/talk.mp4"),
      native("/abs/take2.mov"),
    ]);
    expect(c.texts).toEqual([
      { text: "Title", from: 0, to: 2, y: 0.2 },
      { text: "Later", from: 4, to: 5 },
    ]);
    expect(c.inserts).toEqual([{ path: native("/proj/broll.jpg"), from: 7, to: 9 }]);
    expect(c.sounds).toEqual([
      { path: native("/proj/music.m4a"), at: 0, volume: 0.15, loop: true, duck: true },
    ]);
  });

  test("outline lists each clip in the finished video with what's on it", () => {
    expect(outline(base(), "/proj/edit.json")).toBe(
      [
        "/proj/edit.json: 1080x1920, 0:10.00",
        "c1  0:00.00-0:06.00  talk.mp4 10-16",
        '    t1  0:00.00-0:02.00  text "Title" y 0.2',
        '    t2  0:04.00-0:05.00  text "Later"',
        "c2  0:06.00-0:10.00  take2.mov 3-7  zoom 1.2",
        "    b1  0:07.00-0:09.00  insert broll.jpg",
        "a1  0:00.00  audio music.m4a volume 0.15 loop duck",
      ].join("\n"),
    );
  });
});

describe("overlays (#163)", () => {
  test("an overlay is an insert whose picture is a page, and stays on its clip through split and remove", () => {
    const { project: p } = apply(base(), [
      { op: "add", type: "overlay", page: "cards/lower.html", clip: "c2", from: 1, to: 3 },
      { op: "split", id: "c2", at: 4 },
      { op: "remove", id: "c1" },
    ]);
    expect(p.inserts.find((i) => i.path === "cards/lower.html")?.clip).toBe("c3");
    expect(outline(p, "/proj/edit.json")).toContain("overlay lower.html");
    expect(compile(p, "/proj").inserts).toContainEqual({
      path: native("/proj/cards/lower.html"),
      from: 1,
      to: 3,
    });
    expect(() =>
      apply(base(), [{ op: "add", type: "overlay", page: "x.png", from: 0, to: 1 }]),
    ).toThrow("needs page");
  });
});

describe("generated music (#170)", () => {
  test("a sound takes a generator in place of a path, timed and resolved like a file", () => {
    const { project: p } = apply(base(), [
      {
        op: "add",
        type: "audio",
        generator: {
          generator: "beds/lofi.js",
          tempo: 80,
          energy: [
            [0, 0.2],
            [6, 0.8],
          ],
        },
        clip: "c2",
        at: 1,
        volume: 0.12,
        duck: true,
      },
    ]);
    const c = compile(p, "/proj");
    expect(c.length).toBe(10);
    expect(c.sounds.at(-1)).toEqual({
      generator: {
        generator: native("/proj/beds/lofi.js"),
        tempo: 80,
        energy: [
          [0, 0.2],
          [6, 0.8],
        ],
      },
      at: 7,
      volume: 0.12,
      loop: false,
      duck: true,
    });
    expect(outline(p, "/proj/edit.json")).toContain("a2  0:07.00  music lofi.js volume 0.12 duck");
  });

  test("a sound needs a path or a generator, and a generator's arguments are checked", () => {
    const sound = (s: object) =>
      check({ version: 1, clips: [], texts: [], inserts: [], audio: [{ id: "a1", at: 0, ...s }] });
    expect(() => sound({})).toThrow("needs a path or a generator");
    expect(() => sound({ path: "m.wav", generator: { generator: "g.js" } })).toThrow("not both");
    expect(() => sound({ generator: { generator: "g.wav" } })).toThrow("must be a .js module");
    expect(() => sound({ generator: { generator: "g.js", tempo: 500 } })).toThrow("tempo");
    expect(() =>
      sound({
        generator: {
          generator: "g.js",
          energy: [
            [2, 0.5],
            [1, 0.5],
          ],
        },
      }),
    ).toThrow("time order");
    expect(() => sound({ generator: { generator: "g.js", mood: "sad" } })).toThrow("mood");
  });
});

describe("edit", () => {
  test("makes the file, saves ops, and leaves a bad file alone", () => {
    const dir = mkdtempSync(join(tmpdir(), "timeline-"));
    try {
      const file = join(dir, "edit.json");
      expect(edit(file, [])).toStartWith(`Made ${file}.`);
      edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 1, to: 2 }]);
      expect(JSON.parse(readFileSync(file, "utf8")).clips).toEqual([
        { id: "c1", path: "a.mp4", from: 1, to: 2 },
      ]);
      expect(() => edit(file, [{ op: "trim", id: "c1", to: 0.5 }])).toThrow("from < to");
      expect(JSON.parse(readFileSync(file, "utf8")).clips[0].to).toBe(2);
      writeFileSync(file, "{nope");
      expect(() => edit(file, [])).toThrow("isn't JSON");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// "So today I want to um show you this. Then you go on." in a.mp4, with a pause after "um".
const said: Word[] = (
  [
    ["So", 0.5, 0.7],
    [" today", 0.8, 1.1],
    [" I", 1.2, 1.3],
    [" want", 1.35, 1.5],
    [" to", 1.5, 1.6],
    [" um", 2.0, 2.3],
    [" show", 2.9, 3.1],
    [" you", 3.15, 3.3],
    [" this.", 3.35, 3.7],
    [" Then", 5.0, 5.2],
    [" you", 5.3, 5.4],
    [" go", 5.45, 5.6],
    [" on.", 5.65, 5.9],
  ] as const
).map(([word, start, end]) => ({ word, start, end }));
const words = (path: string) => (path === "a.mp4" ? said : []);
const talk = (): Project =>
  check({
    version: 1,
    clips: [{ id: "c1", path: "a.mp4", from: 0, to: 10 }],
    texts: [{ id: "t1", text: "show!", clip: "c1", from: 3, to: 3.5 }],
  });
const spans = (p: Project) => p.clips.map(({ id, from, to }) => [id, from, to]);

describe("cut_words", () => {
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
    expect(() => apply(p, [{ op: "cut_words", text: "gemini" }], fixed)).toThrow("isn't said");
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

test("transcript shows each clip's words at their time in the finished video", () => {
  const p = check({
    version: 1,
    clips: [
      { id: "c1", path: "a.mp4", from: 4.8, to: 6 },
      { id: "c2", path: "b.mov", from: 0, to: 2 },
      { id: "c3", path: "a.mp4", from: 0, to: 4 },
    ],
  });
  expect(transcript(p, "/e.json", words)).toBe(
    [
      "/e.json: the words in the cut (0:07.20)",
      "c1  0:00.00  a.mp4 4.8-6",
      "    [0:00.20] Then you go on.",
      "c2  0:01.20  b.mov 0-2",
      "    (no speech)",
      "c3  0:03.20  a.mp4 0-4",
      "    [0:03.70] So today I want to um show you this.",
    ].join("\n"),
  );
  expect(wanted(p, [{ op: "add", type: "clip", path: "c.mp4", from: 1, to: 2 }])).toEqual(
    new Map([
      [
        "a.mp4",
        [
          { from: 4.8, to: 6 },
          { from: 0, to: 4 },
        ],
      ],
      ["b.mov", [{ from: 0, to: 2 }]],
      ["c.mp4", [{ from: 1, to: 2 }]],
    ]),
  );
});

test("splitting a sped-up clip by a 1 ms text keeps the text (#235)", () => {
  const p = check({
    version: 1,
    clips: [{ id: "c1", path: "a.mp4", from: 0, to: 10, speed: 1.5 }],
    texts: [{ id: "t1", text: "x", clip: "c1", from: 1, to: 1.001 }],
  });
  const { project } = apply(p, [{ op: "split", id: "c1", at: 1.49925 }]);
  expect(project.texts[0]).toMatchObject({ clip: "c2", from: 0, to: 0.001 });
});

test("a split just before a move on a sped-up clip leaves the move on the second half (#235)", () => {
  const p = check({
    version: 1,
    clips: [
      {
        id: "c1",
        path: "a.mp4",
        from: 0,
        to: 6,
        speed: 1.5,
        moves: [{ at: 1, zoom: 1.5 }],
      },
    ],
  });
  // The first half is 0.9996 s long: the move at 1 s isn't on it.
  const { project } = apply(p, [{ op: "split", id: "c1", at: 1.4994 }]);
  expect(project.clips[0]?.moves).toBeUndefined();
  // 0.0004 s into the second half, kept to the millisecond.
  expect(project.clips[1]?.moves?.[0]?.at).toBe(0);
});

test("with words heard, wanted follows a trim of a clip cut_words split off (#235)", () => {
  const p = check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 0, to: 4 }] });
  const ops = [
    { op: "cut_words", text: "um" },
    { op: "trim", id: "c2", to: 8 },
    { op: "cut_words", text: "go on" },
  ];
  // Before any words, c2 doesn't exist yet: only c1's stretch is asked for.
  expect(wanted(p, ops).get("a.mp4")).toEqual([{ from: 0, to: 4 }]);
  // With them, the first cut splits c1 and the trim reaches to 8 s, where "go on" is.
  const spans = wanted(p, ops, words).get("a.mp4") ?? [];
  expect(spans.some((s) => s.to === 8)).toBe(true);
});

test("transcription is a model's file name and a language code (#235)", () => {
  const base = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  expect(
    check({ ...base, transcription: { model: "ggml-base.en.bin", language: "en" } }).transcription,
  ).toEqual({
    model: "ggml-base.en.bin",
    language: "en",
  });
  expect(() => check({ ...base, transcription: { model: "../data.db" } })).toThrow(
    "transcription.model",
  );
  expect(() => check({ ...base, transcription: { language: "english" } })).toThrow(
    "transcription.language",
  );
});

test("wanted goes on past an op on a clip only cut_words makes (#235)", () => {
  const p = check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 0, to: 4 }] });
  const ops = [
    { op: "cut_words", text: "um" },
    { op: "trim", id: "c2", from: 3 },
    { op: "add", type: "clip", path: "new.mov", from: 1, to: 2 },
  ];
  expect(wanted(p, ops).get("new.mov")).toEqual([{ from: 1, to: 2 }]);
});

test("wanted counts a trim earlier in the batch than cut_words (#235)", () => {
  const p = check({ version: 1, clips: [{ id: "c1", path: "a.mp4", from: 2, to: 4 }] });
  const ops = [
    { op: "trim", id: "c1", to: 8 },
    { op: "cut_words", text: "go on" },
  ];
  expect(wanted(p, ops).get("a.mp4")).toEqual([
    { from: 2, to: 4 },
    { from: 2, to: 8 },
  ]);
});

describe("speed, moves and transitions", () => {
  const moving = (): Project =>
    check({
      version: 1,
      clips: [
        { id: "c1", path: "a.mp4", from: 0, to: 4 },
        {
          id: "c2",
          path: "a.mp4",
          from: 10,
          to: 18,
          speed: 2,
          zoom: 1,
          moves: [
            { at: 2, zoom: 1.5 },
            { at: 4, focus: { x: 0.3, y: 0.5 }, ease: "linear" },
          ],
          transition: { type: "fadeblack", duration: 0.5 },
        },
      ],
      texts: [{ id: "t1", text: "x", clip: "c2", from: 3, to: 3.5 }],
    });

  test("framing eases between moves and holds after the last", () => {
    const c = moving().clips[1] as Parameters<typeof framing>[0];
    expect(framing(c, 0)).toEqual({ focus: { x: 0.5, y: 0.5 }, zoom: 1 });
    // Halfway through a smooth move is halfway; a quarter is less than a quarter.
    expect(framing(c, 1).zoom).toBeCloseTo(1.25);
    expect(framing(c, 0.5).zoom).toBeCloseTo(1 + 0.5 * 0.15625);
    // The linear move to the new focus, half done; the zoom holds.
    expect(framing(c, 3)).toEqual({ focus: { x: 0.4, y: 0.5 }, zoom: 1.5 });
    expect(framing(c, 9)).toEqual({ focus: { x: 0.3, y: 0.5 }, zoom: 1.5 });
  });

  test("a clip twice as fast lasts half as long, and a transition starts it over the clip before", () => {
    const p = moving();
    // c2 is 8 s of source at 2x: 4 s, starting 0.5 s before c1 ends.
    expect(outline(p, "/e.json").split("\n").slice(0, 3)).toEqual([
      "/e.json: size of the first clip's source, 0:07.50",
      "c1  0:00.00-0:04.00  a.mp4 0-4",
      "c2  0:03.50-0:07.50  a.mp4 10-18  fadeblack in 0.5 s  speed 2x  moves 2s zoom 1.5; 4s focus 0.3,0.5",
    ]);
    expect(compile(p, "/").texts[0]).toMatchObject({ from: 6.5, to: 7 });
    expect(compile(p, "/").clips[1]).toMatchObject({ speed: 2, transition: { type: "fadeblack" } });
  });

  test("split and trim keep a fast clip's moves and attachments on the same picture", () => {
    // 14 s of source is 2 s into c2 at 2x: right at the first move.
    const { project } = apply(moving(), [{ op: "split", id: "c2", at: 14 }]);
    const [, first, second] = project.clips;
    expect(first).toMatchObject({ from: 10, to: 14, moves: [{ at: 2, zoom: 1.5 }] });
    expect(first?.transition).toEqual({ type: "fadeblack", duration: 0.5 });
    expect(second).toMatchObject({ from: 14, to: 18, zoom: 1.5 });
    expect(second?.moves).toEqual([{ at: 2, focus: { x: 0.3, y: 0.5 }, ease: "linear" }]);
    expect(second?.transition).toBeUndefined();
    // t1 was 3 s into c2: 1 s into the second half.
    expect(project.texts[0]).toMatchObject({ clip: second?.id, from: 1, to: 1.5 });

    // 2 s of source off the start at 2x is 1 s of the clip: its framing there becomes its start.
    const trimmed = apply(moving(), [{ op: "trim", id: "c2", from: 12 }]).project.clips[1];
    expect(trimmed?.zoom).toBeCloseTo(1.25);
    expect(trimmed?.moves?.map((m) => m.at)).toEqual([1, 3]);
  });

  test("refuses a transition on the first clip, one longer than a clip, an unknown one, and moves out of order", () => {
    const one = (c: object) => () => check({ version: 1, clips: [c] });
    expect(
      one({ id: "c1", path: "a", from: 0, to: 2, transition: { type: "fade", duration: 1 } }),
    ).toThrow("can't have a transition");
    expect(
      one({ id: "c1", path: "a", from: 0, to: 2, transition: { type: "spin", duration: 1 } }),
    ).toThrow("must be one of fade");
    expect(
      one({
        id: "c1",
        path: "a",
        from: 0,
        to: 2,
        moves: [
          { at: 1, zoom: 2 },
          { at: 0.5, zoom: 1 },
        ],
      }),
    ).toThrow("rising times");
    expect(one({ id: "c1", path: "a", from: 0, to: 2, moves: [{ at: 3, zoom: 2 }] })).toThrow(
      "within the clip's 2.00 s",
    );
    expect(() =>
      apply(moving(), [{ op: "set", id: "c2", transition: { type: "fade", duration: 4.5 } }]),
    ).toThrow("longer than c2 or the clip before it");
  });
});

describe("J and L cuts", () => {
  const cuts = () =>
    check({
      version: 1,
      clips: [
        { id: "c1", path: "a.mp4", from: 10, to: 14 },
        { id: "c2", path: "b.mp4", from: 20, to: 24, lead: 0.5 },
        { id: "c3", path: "a.mp4", from: 30, to: 34, speed: 2, lead: -0.5 },
      ],
    });

  test("a lead moves each clip's sound off its picture, in its own source's time", () => {
    const [c1, c2, c3] = compile(cuts(), "/").clips;
    // c2's sound starts 0.5 s early, so c1's stops 0.5 s early.
    expect(c1?.sound).toEqual({ from: 10, to: 13.5 });
    // c3's L cut: c2's sound runs 0.5 s past its picture.
    expect(c2?.sound).toEqual({ from: 19.5, to: 24.5 });
    // c3's starts 0.5 s late, which at 2x is 1 s of its source.
    expect(c3?.sound).toEqual({ from: 31, to: 34 });
    expect(outline(cuts(), "/e.json")).toContain("c2  0:04.00-0:08.00  b.mp4 20-24  J cut 0.5 s");
    expect(outline(cuts(), "/e.json")).toContain("L cut 0.5 s");
  });

  test("a split keeps the lead on the first half, where the cut is", () => {
    const { project } = apply(cuts(), [{ op: "split", id: "c2", at: 22 }]);
    expect(project.clips[1]?.lead).toBe(0.5);
    expect(project.clips[2]?.lead).toBeUndefined();
  });

  test("refuses a lead on the first clip, with a transition, or longer than the clips", () => {
    const two =
      (lead: number, extra = {}) =>
      () =>
        check({
          version: 1,
          clips: [
            { id: "c1", path: "a", from: 0, to: 2 },
            { id: "c2", path: "a", from: 5, to: 7, lead, ...extra },
          ],
        });
    expect(() =>
      check({ version: 1, clips: [{ id: "c1", path: "a", from: 0, to: 2, lead: 1 }] }),
    ).toThrow("can't have a lead");
    expect(two(0.5, { transition: { type: "fade", duration: 0.5 } })).toThrow(
      "a transition and a lead",
    );
    expect(two(2.5)).toThrow("more than c2 or the clip before it lasts");
  });
});

describe("adjustment layers and insert looks (#198)", () => {
  test("an adjust stays on its clip through a split, and compiles to finished-video times", () => {
    const { project } = apply(base(), [
      {
        op: "add",
        type: "adjust",
        clip: "c1",
        from: 4.5,
        to: 5.5,
        effects: [{ name: "color", saturation: 0 }],
      },
      {
        op: "add",
        type: "insert",
        path: "green.mp4",
        clip: "c1",
        from: 1,
        to: 2,
        box: { x: 0.5, y: 0, w: 0.5, h: 0.5 },
        effects: [{ name: "chromakey" }],
      },
      { op: "split", id: "c1", at: 14 },
    ]);
    expect(project.adjust).toEqual([
      { id: "j1", clip: "c3", from: 0.5, to: 1.5, effects: [{ name: "color", saturation: 0 }] },
    ]);
    const cut = compile(project, "/p");
    expect(cut.adjust).toEqual([
      { from: 4.5, to: 5.5, effects: [{ name: "color", saturation: 0 }] },
    ]);
    expect(cut.inserts.find((i) => i.box)).toMatchObject({
      from: 1,
      to: 2,
      box: { x: 0.5, y: 0, w: 0.5, h: 0.5 },
      effects: [{ name: "chromakey" }],
    });
    expect(outline(project, "p.json")).toContain("adjust effects color");
    // Removing its clip takes it too.
    expect(apply(project, [{ op: "remove", id: "c3" }]).project.adjust).toEqual([]);
  });

  test("an insert's box takes the path track gives (#200)", () => {
    const box = {
      x: 0,
      y: 0,
      w: 0.2,
      h: 0.1,
      path: [
        { at: 0, x: 0.1, y: 0.2 },
        { at: 1, x: 0.3, y: 0.2 },
      ],
    };
    const { project } = apply(base(), [
      { op: "add", type: "insert", path: "t.png", from: 0, to: 1, box },
    ]);
    expect(project.inserts.find((i) => i.path === "t.png")?.box).toEqual(box);
    const bad = {
      ...box,
      path: [
        { at: 1, x: 0, y: 0 },
        { at: 0, x: 0, y: 0 },
      ],
    };
    expect(() =>
      apply(base(), [{ op: "add", type: "insert", path: "t.png", from: 0, to: 1, box: bad }]),
    ).toThrow("rising");
  });

  test("an adjust needs effects", () => {
    expect(() => apply(base(), [{ op: "add", type: "adjust", from: 0, to: 1 }])).toThrow(
      "needs effects",
    );
  });
});

test("a generated sound can say how long its bed is (#266)", () => {
  const p = check({
    version: 1,
    clips: [],
    texts: [],
    inserts: [],
    audio: [{ id: "m", at: 0, generator: { generator: "/g/lofi.js", length: 74.4 } }],
  });
  expect(p.audio[0]?.generator?.length).toBe(74.4);
  expect(() =>
    check({
      version: 1,
      clips: [],
      texts: [],
      inserts: [],
      audio: [{ id: "m", at: 0, generator: { generator: "/g/lofi.js", length: 0 } }],
    }),
  ).toThrow("length must be a number from 1 to 7200");
});

test("level is true or { target }, and the outline says so (#265)", () => {
  const base = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  expect(check({ ...base, level: true }).level).toEqual({ target: -16 });
  expect(check({ ...base, level: { target: -18 } }).level).toEqual({ target: -18 });
  expect(check({ ...base, level: false }).level).toBeUndefined();
  expect(() => check({ ...base, level: { target: -2 } })).toThrow("level.target");
  expect(outline(check({ ...base, level: true }), "p.json")).toContain(
    "sources levelled to -16 LUFS",
  );
});

test("a split or trim keeps a clip's mask on the picture it was on (#257)", () => {
  const mask = {
    shape: "rect",
    x: 0,
    y: 0,
    w: 0.2,
    h: 0.2,
    end: { x: 0.8, y: 0, w: 0.2, h: 0.2 },
  };
  const tracked = {
    shape: "rect",
    w: 0.1,
    h: 0.1,
    path: [
      { at: 0, x: 0, y: 0 },
      { at: 10, x: 1, y: 0 },
    ],
  };
  const p = check({
    version: 1,
    clips: [
      {
        id: "c1",
        path: "a.mp4",
        from: 0,
        to: 10,
        effects: [
          { name: "blur", mask },
          { name: "blur", mask: tracked },
        ],
      },
    ],
  });
  const halves = apply(p, [{ op: "split", id: "c1", at: 5 }]).project.clips;
  const masks = (i: number) =>
    (halves[i]?.effects ?? []).map(
      (e) => (e as Record<string, unknown>).mask as Record<string, unknown>,
    );
  // The box was halfway at the split: the first half ends there, the second starts there.
  expect(masks(0)[0]).toMatchObject({ x: 0, end: { x: 0.4 } });
  expect(masks(1)[0]).toMatchObject({ x: 0.4, end: { x: 0.8 } });
  // The second half's path starts where the subject was at 5 s.
  expect(masks(1)[1]?.path).toEqual([
    { at: 0, x: 0.5, y: 0 },
    { at: 5, x: 1, y: 0 },
  ]);
  const trimmed = apply(p, [{ op: "trim", id: "c1", from: 2 }]).project.clips[0];
  const t = (trimmed?.effects ?? []).map(
    (e) => (e as Record<string, unknown>).mask as Record<string, unknown>,
  );
  expect(t[0]).toMatchObject({ x: 0.16, end: { x: 0.8 } });
  expect((t[1]?.path as { at: number; x: number; y: number }[] | undefined)?.[0]).toEqual({
    at: 0,
    x: 0.2,
    y: 0,
  });
});

describe("look (#262)", () => {
  const empty: Project = { version: 1, clips: [], texts: [], inserts: [], audio: [] };

  test("set keeps the look, and the outline says whether it's approved", () => {
    const { project } = apply(empty, [{ op: "set", look: { file: "/p/dusk.ts", mood: "calm" } }]);
    expect(project.look).toEqual({ file: "/p/dusk.ts", mood: "calm" });
    expect(outline(project, "p.json")).toContain("look dusk.ts (calm), not approved yet");
    const approved = apply(project, [
      { op: "set", look: { file: "/p/dusk.ts", mood: "calm", approved: true } },
    ]).project;
    expect(outline(approved, "p.json")).toContain("look dusk.ts (calm), approved");
    expect(apply(approved, [{ op: "set", look: null }]).project.look).toBeUndefined();
  });

  test("a misspelt look field is an error", () => {
    expect(() => check({ ...empty, look: { file: "/p/a.ts", aproved: true } })).toThrow(
      "look has no aproved",
    );
    expect(() => check({ ...empty, look: { mood: "calm" } })).toThrow("look.file");
  });
});

describe("the look gate (#264)", () => {
  const base: Project = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  const text = { id: "t1", text: "Hi", from: 0, to: 1 };

  test("a plain cut with no graphics renders without a look", () => {
    expect(lookGate(base)).toBeUndefined();
    expect(
      lookGate({ ...base, inserts: [{ id: "b", path: "/p/broll.mp4", from: 0, to: 1 }] }),
    ).toBeUndefined();
  });

  test("graphics without an approved look are refused, with what to ask", () => {
    const why = lookGate({ ...base, texts: [text] }) ?? "";
    expect(why).toContain("What vibe should this video have?");
    expect(why).toContain("Should I edit with this look, or what should change?");
    expect(
      lookGate({ ...base, inserts: [{ id: "o", path: "/p/title.html", from: 0, to: 1 }] }),
    ).toBeDefined();
    expect(
      lookGate({ ...base, texts: [text], look: { file: "/p/l.ts", approved: false } }),
    ).toBeDefined();
  });

  test("an approved look, or the user's word to skip, lets it render", () => {
    expect(
      lookGate({ ...base, texts: [text], look: { file: "/p/l.ts", approved: true } }),
    ).toBeUndefined();
    expect(lookGate({ ...base, texts: [text], look: { skipped: true } })).toBeUndefined();
  });

  test("a skipped look needs no file, and the outline says it was skipped", () => {
    const p = check({ ...base, look: { skipped: true, by: "user" } });
    expect(outline(p, "p.json")).toContain("look skipped by the user");
    expect(() => check({ ...base, look: { mood: "calm" } })).toThrow("look.file");
  });
});
