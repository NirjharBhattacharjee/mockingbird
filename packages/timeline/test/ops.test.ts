import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, check, compile, edit } from "../src/index.ts";
import { base, native } from "./talk.ts";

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
