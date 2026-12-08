import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, read, titleOf } from "../src/changes.ts";
import { edit, load } from "../src/index.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const base = () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-changes-"));
  dirs.push(dir);
  const file = join(dir, "project.json");
  edit(file, [
    { op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 },
    { op: "add", type: "clip", path: "b.mp4", from: 2, to: 5 },
  ]);
  return file;
};

test("says each change in words, with the frames before and after", () => {
  const file = base();
  const a = load(file).project;
  edit(file, [
    { op: "trim", id: "c1", from: 1.2 },
    { op: "add", type: "text", text: "Hello", clip: "c2", from: 1, to: 2 },
    { op: "set", captions: {} },
    { op: "move", id: "c2", index: 0 },
  ]);
  const changes = describe(a, load(file).project);
  expect(changes.map((c) => c.text)).toEqual([
    "Clip 2 (a.mp4) trimmed 1.2s shorter: starts 1.2s later",
    "Clip 1 (b.mp4) moved earlier (was clip 2)",
    'Text "Hello" added at 0:01.0',
    "Captions turned on",
  ]);
  expect(changes[0]?.before).toEqual({ path: "a.mp4", t: 0 });
  expect(changes[0]?.after).toEqual({ path: "a.mp4", t: 1.2 });
  // The text is 1 s into c2, which now opens the video: 3 s into b.mp4.
  expect(changes[2]?.after).toEqual({ path: "b.mp4", t: 3 });
  expect(titleOf(changes)).toBe("Clip 2 (a.mp4) trimmed 1.2s shorter: starts 1.2s later (+3 more)");
});

test("a removed clip and a first version", () => {
  const file = base();
  const a = load(file).project;
  edit(file, [{ op: "remove", id: "c2" }]);
  expect(describe(a, load(file).project).map((c) => c.text)).toEqual([
    "Clip removed (was clip 2 at 0:04.0, b.mp4)",
  ]);
  expect(describe(undefined, a)[0]?.text).toBe("Clip 1 added at 0:00.0 (a.mp4, 0s to 4s)");
});

test("clips counted in one cut, a reorder that says what moved, and no ids", () => {
  const file = base();
  edit(file, [
    { op: "add", type: "clip", path: "c.mp4", from: 0, to: 2 },
    { op: "add", type: "text", text: "Hi", clip: "c1", from: 0, to: 1 },
    { op: "add", type: "audio", generator: { generator: "bed.js" }, at: 0 },
  ]);
  const a = load(file).project;
  const said = (ops: unknown[]) => {
    edit(file, ops);
    const out = describe(a, load(file).project).map((c) => c.text);
    writeFileSync(file, JSON.stringify(a));
    return out;
  };
  // The first clip goes and the second is trimmed: one is "Clip 1" now, the other says what it was.
  expect(
    said([
      { op: "remove", id: "c1" },
      { op: "trim", id: "c2", to: 4 },
    ]),
  ).toEqual([
    "Clip 1 (b.mp4) trimmed 1s shorter: ends 1s earlier",
    "Clip removed (was clip 1 at 0:00.0, a.mp4)",
    'Text "Hi" removed (was at 0:00.0)',
  ]);
  // Every clip in a new place isn't one move.
  const [, , third] = a.clips;
  expect(
    said([
      { op: "move", id: third?.id, index: 0 },
      { op: "move", id: "c2", index: 1 },
    ]),
  ).toEqual(["Clips put in a new order (they were clips 3, 2, 1)"]);
  // A text tied to another clip says so by place, and a sound with no file has a name.
  expect(said([{ op: "set", id: a.texts[0]?.id, clip: "c2" }])).toEqual([
    'Text "Hi" at 0:04.0 changed: clip 1 → 2',
  ]);
  expect(said([{ op: "remove", id: a.audio[0]?.id }])).toEqual([
    "Sound music removed (was at 0:00.0)",
  ]);
});

test("a move in the picture is said in words, never in numbers", () => {
  const file = base();
  const box = { x: 0.1, y: 0.1, w: 0.3, h: 0.3 };
  edit(file, [
    { op: "add", type: "text", text: "Hello", from: 1, to: 2 },
    { op: "add", type: "text", text: "Low", from: 1, to: 2, y: 0.9 },
    { op: "add", type: "insert", path: "pic.png", from: 0, to: 2 },
    { op: "add", type: "insert", path: "logo.png", from: 0, to: 2, box },
    { op: "set", captions: { perCue: 2 } },
  ]);
  /** What the project's changes read as after `ops`. */
  const said = (ops: object[]) => {
    const a = load(file).project;
    edit(file, ops);
    return describe(a, load(file).project).map((c) => c.text);
  };
  const all = said([
    { op: "set", id: "t1", y: 0.2 },
    { op: "set", id: "t2", y: 0.95, text: "Lower" },
    { op: "set", id: "b1", box: { x: 0.5, y: 0.5, w: 0.4, h: 0.4 } },
    { op: "set", id: "b2", box: { ...box, x: 0.4 } },
    { op: "set", captions: { perCue: 3, y: 0.5 } },
  ]);
  expect(all).toEqual([
    'Text "Hello" at 0:01.0 moved up',
    'Text "Lower" at 0:01.0 moved down',
    'Text "Lower" at 0:01.0 changed: text Low → Lower',
    "B-roll pic.png at 0:00.0 made smaller",
    "B-roll logo.png at 0:00.0 moved",
    "Captions moved up",
    "Captions changed: perCue 2 → 3",
  ]);
  expect(all.join()).not.toMatch(/\by\b|box/);

  expect(said([{ op: "set", id: "b2", box: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 } }])).toEqual([
    "B-roll logo.png at 0:00.0 made bigger",
  ]);
  expect(said([{ op: "set", id: "b2", box: { x: 0.1, y: 0.1, w: 0.9, h: 0.4 } }])).toEqual([
    "B-roll logo.png at 0:00.0 given a new shape",
  ]);
  const path = [{ at: 0, x: 0.1, y: 0.1 }];
  expect(said([{ op: "set", id: "b2", box: { x: 0.1, y: 0.1, w: 0.9, h: 0.4, path } }])).toEqual([
    "B-roll logo.png at 0:00.0 now follows something in the picture",
  ]);
  expect(said([{ op: "set", id: "b2", box: { x: 0.1, y: 0.1, w: 0.9, h: 0.4 } }])).toEqual([
    "B-roll logo.png at 0:00.0 no longer follows anything",
  ]);
  expect(said([{ op: "set", id: "b1", box: null }])).toEqual([
    "B-roll pic.png at 0:00.0 made bigger",
  ]);
  expect(said([{ op: "set", captions: { perCue: 3, y: 0.8 } }])).toEqual(["Captions moved down"]);
  // The place it already had, written out, is no change to say.
  expect(said([{ op: "set", id: "t1", y: 0.2 }])).toEqual([]);
  expect(said([{ op: "set", captions: null }])).toEqual(["Captions turned off"]);
});

test("read takes a project and nothing else", () => {
  expect(read('{"version":1,"clips":[],"texts":[],"inserts":[],"audio":[]}')?.clips).toEqual([]);
  expect(read('{"name":"a look"}')).toBeUndefined();
  expect(read("<p>a page</p>")).toBeUndefined();
  expect(read(undefined)).toBeUndefined();
});
