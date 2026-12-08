import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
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
    "Clip 2 trimmed 1.2s shorter: starts 1.2s later",
    "Clips put in a new order",
    'Text "Hello" added at 0:01.0',
    "captions turned on",
  ]);
  expect(changes[0]?.before).toEqual({ path: "a.mp4", t: 0 });
  expect(changes[0]?.after).toEqual({ path: "a.mp4", t: 1.2 });
  // The text is 1 s into c2, which now opens the video: 3 s into b.mp4.
  expect(changes[2]?.after).toEqual({ path: "b.mp4", t: 3 });
  expect(titleOf(changes)).toBe("Clip 2 trimmed 1.2s shorter: starts 1.2s later (+3 more)");
});

test("a removed clip and a first version", () => {
  const file = base();
  const a = load(file).project;
  edit(file, [{ op: "remove", id: "c2" }]);
  expect(describe(a, load(file).project).map((c) => c.text)).toEqual([
    "Clip 2 removed (was at 0:04.0, b.mp4)",
  ]);
  expect(describe(undefined, a)[0]?.text).toBe("Clip 1 added at 0:00.0 (a.mp4, 0s to 4s)");
});

test("read takes a project and nothing else", () => {
  expect(read('{"version":1,"clips":[],"texts":[],"inserts":[],"audio":[]}')?.clips).toEqual([]);
  expect(read('{"name":"a look"}')).toBeUndefined();
  expect(read("<p>a page</p>")).toBeUndefined();
  expect(read(undefined)).toBeUndefined();
});
