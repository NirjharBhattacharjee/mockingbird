import { expect, test } from "bun:test";
import { check, transcript, wanted } from "../src/index.ts";
import { words } from "./talk.ts";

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
