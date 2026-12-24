import { afterEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import {
  askAgain,
  askOnce,
  initProject,
  keep,
  keepChanges,
  keeping,
  newThread,
  saveVersion,
  stays,
  unsaved,
  versions,
} from "../src/index.ts";

/** Review, the dialogs' check and a keep ask git each thing once (#1150): a run costs most on Windows. */

setDefaultTimeout(20_000); // many git runs each, on a machine that can be busy

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const says = (dir: string, name: string, text: string) => {
  mkdirSync(join(dir, "videos", name), { recursive: true });
  edit(join(dir, "videos", name, "project.json"), [
    { op: "add", type: "text", text, from: 0, to: 1 },
  ]);
  saveVersion(dir);
};

function project() {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-once-")));
  dirs.push(top);
  const dir = join(top, "Shots");
  mkdirSync(dir);
  initProject(dir);
  says(dir, "Film", "start");
  const thread = (name: string) => newThread(dir, name, join(top, "threads"));
  return { dir, one: thread("one"), two: thread("two") };
}

/** How many git runs `work` takes. */
function runs(work: () => unknown): number {
  const spy = spyOn(Bun, "spawnSync");
  try {
    work();
    return spy.mock.calls.length;
  } finally {
    spy.mockRestore();
  }
}

test("Review, the dialogs' check and a keep take no more git runs than this, however many files changed", () => {
  const { dir, one, two } = project();
  says(one, "One", "one");
  keep(one, "One");
  // The project has moved on, and this thread has kept before: each step has the most to ask.
  says(two, "Two", "two");
  keep(two, "Two");
  for (let n = 0; n < 12; n++) says(two, `More ${n}`, "more");
  writeFileSync(join(two, "videos", "Two", "title.mp4"), "made here");
  edit(join(two, "videos", "Two", "project.json"), [
    { op: "add", type: "insert", path: "title.mp4", from: 0, to: 1 },
  ]);
  saveVersion(two);
  says(one, "One", "again");
  keep(one, "One");
  const ids = [dir, two].map((d) => versions(d)[0]?.id ?? "") as [string, string];
  expect(runs(() => keeping(two))).toBeLessThanOrEqual(12);
  expect(runs(() => keepChanges(two, ...ids))).toBeLessThanOrEqual(7);
  expect(runs(() => stays(two, dir, true))).toBeLessThanOrEqual(7);
  expect(runs(() => keep(two, "Two"))).toBeLessThanOrEqual(35);
});

test("what git said is asked again after a save there, and what's unsaved always", () => {
  const { dir, one } = project();
  const count = (d: string) => versions(d).length;
  askOnce(() => {
    expect([count(dir), count(one)]).toEqual([1, 1]);
    expect(runs(() => [count(dir), count(one)])).toBe(0);
    says(one, "One", "one");
    expect(runs(() => count(dir))).toBe(0); // a save in the thread is none of the project's
    expect(count(one)).toBe(2);
    expect(unsaved(one)).toBe(false);
    writeFileSync(join(one, "look.css"), "a");
    expect(unsaved(one)).toBe(true);
    askAgain();
    expect(runs(() => count(dir))).toBe(1);
  });
  expect(runs(() => [count(dir), count(dir)])).toBe(2); // nothing is kept past the end
});
