import { afterEach, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { readProject } from "../src/workspace/projects.ts";
import { render, renders } from "../src/workspace/renders.ts";

/** #582: a project file is parsed once per change, and a render the last walk found is served without walking. */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-known-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The least an MP4 can be and still be finished. */
const mp4 = (fill: string) => `\0\0\0\x0c${fill}\0\0\0\x08moov`;

test("a rewritten project file is read again, and its value can't be changed", () => {
  const file = join(temp(), "videos", "A", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 1 }]);
  const first = readProject(file);
  expect(first?.clips.length).toBe(1);
  expect(readProject(file)).toBe(first); // unchanged: the same value, not parsed again
  expect(() => (first?.clips ?? []).push(first?.clips[0] as never)).toThrow();
  edit(file, [{ op: "add", type: "clip", path: "b.mp4", from: 0, to: 1 }]);
  // Even when the rewrite keeps the old time, its size gives it away.
  const t = new Date(Date.now() - 60_000);
  utimesSync(file, t, t);
  expect(readProject(file)?.clips.length).toBe(2);
  writeFileSync(file, "not a project");
  expect(readProject(file)).toBeUndefined();
  rmSync(file);
  expect(() => readProject(file)).toThrow();
});

test("a remembered render is served only while it's still the file the walk found", () => {
  const dir = temp();
  const at = join(dir, "videos", "Film");
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "a-render-1.mp4"), mp4("ftypaaaa"));
  writeFileSync(join(at, "a-render-2.mp4"), mp4("ftypbbbb"));
  expect(renders(dir).map((o) => o.name)).toHaveLength(2);
  expect(render(dir, "videos/Film/a-render-1.mp4")?.bytes).toBe(20);

  // Deleted since: a 404, never what the last walk saw.
  rmSync(join(at, "a-render-1.mp4"));
  expect(render(dir, "videos/Film/a-render-1.mp4")).toBeUndefined();

  // Swapped for a link to a file elsewhere: refused as the walk refuses it.
  const elsewhere = join(temp(), "private.mp4");
  writeFileSync(elsewhere, mp4("ftypbbbb"));
  rmSync(join(at, "a-render-2.mp4"));
  symlinkSync(elsewhere, join(at, "a-render-2.mp4"));
  expect(render(dir, "videos/Film/a-render-2.mp4")).toBeUndefined();

  // A folder on the path swapped for a link: the file is the same bytes, but not where the walk found it.
  writeFileSync(join(at, "a-render-3.mp4"), mp4("ftypcccc"));
  expect(renders(dir).map((o) => o.name)).toContain("videos/Film/a-render-3.mp4");
  const moved = join(temp(), "Film");
  renameSync(at, moved);
  symlinkSync(moved, at);
  expect(render(dir, "videos/Film/a-render-3.mp4")).toBeUndefined();
});

test("a remembered render that a project now plays, or a name never walked, isn't served", () => {
  const dir = temp();
  const at = join(dir, "videos", "Film");
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "b-roll.mp4"), mp4("ftypsrc "));
  writeFileSync(join(dir, "footage.mp4"), mp4("ftypfoot"));
  mkdirSync(join(dir, "footage"));
  writeFileSync(join(dir, "footage", "x.mp4"), mp4("ftypxxxx"));
  expect(renders(dir).map((o) => o.name)).toContain("videos/Film/b-roll.mp4");
  edit(join(at, "project.json"), [
    { op: "add", type: "insert", path: "b-roll.mp4", from: 0, to: 1 },
  ]);
  expect(render(dir, "videos/Film/b-roll.mp4")).toBeUndefined();
  expect(render(dir, "footage/x.mp4")).toBeUndefined(); // in a folder the walk skips
  expect(render(dir, "../x.mp4")).toBeUndefined();
  expect(render(dir, "footage.mp4")?.bytes).toBe(20);
});
