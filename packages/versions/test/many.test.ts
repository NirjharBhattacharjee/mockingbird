import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { git } from "../src/git.ts";
import { changes, changesMany, initProject, saveVersion, versions } from "../src/index.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A project with a Bangla-named video, a graphic added then removed, binary bytes and an empty version. */
function history() {
  const dir = join(realpathSync.native(mkdtempSync(join(tmpdir(), "mb-many-"))), "My Video");
  dirs.push(dirname(dir));
  const file = join(dir, "videos", "ভিডিও এক", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 }]);
  initProject(dir);
  saveVersion(dir); // the first version: a root commit
  edit(file, [{ op: "add", type: "clip", path: "b.mp4", from: 2, to: 5 }]);
  writeFileSync(join(dir, "videos", "ভিডিও এক", "শিরোনাম.html"), "<p>হ্যালো</p>");
  saveVersion(dir);
  writeFileSync(join(dir, "raw.js"), Buffer.from(Array.from({ length: 256 }, (_, i) => i)));
  edit(file, [{ op: "trim", id: "c2", to: 4 }]);
  saveVersion(dir);
  rmSync(join(dir, "videos", "ভিডিও এক", "শিরোনাম.html"));
  saveVersion(dir);
  git(dir, ["commit", "-q", "--allow-empty", "-m", "Nothing changed"]);
  return dir;
}

const pairsOf = (dir: string) => {
  const list = versions(dir);
  return list.map((v, i): [string, string] => [list[i + 1]?.id ?? "root", v.id]);
};

test("read together, each version's changes are what reading it alone says (#584)", () => {
  const dir = history();
  const pairs = pairsOf(dir);
  expect(pairs.length).toBe(5);
  const alone = pairs.map(([from, to]) => changes(dir, from, to));
  const spawn = spyOn(Bun, "spawnSync");
  try {
    expect(changesMany(dir, pairs)).toEqual(alone);
    expect(spawn).toHaveBeenCalledTimes(2); // one diff-tree, one cat-file
  } finally {
    spawn.mockRestore();
  }
  const said = alone.flat().map((c) => c.text);
  expect(said).toContain("A graphic of video ভিডিও এক added");
  expect(said).toContain("A graphic of video ভিডিও এক removed");
  expect(said).toContain("A file added"); // the binary one
  expect(alone[0]).toEqual([]); // the empty version
});

test("pairs it can't read together are read one at a time, and an unreadable one isn't said to have no changes", () => {
  const dir = history();
  const [, newest = "", older = ""] = versions(dir).map((v) => v.id);
  const asked: [string, string][] = [
    ["root", newest], // not a first version: diffed from nothing, which diff-tree can't
    [older, newest],
    [older, "abcdef1"], // no such version
  ];
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(changesMany(dir, asked)).toEqual([
      changes(dir, "root", newest),
      changes(dir, older, newest),
      undefined,
    ]);
  } finally {
    quiet.mockRestore();
  }
  expect(changesMany(dir, [])).toEqual([]);
});

test("a pair named by an abbreviated id says what reading it alone says", () => {
  const dir = history();
  const [, newest = "", older = ""] = versions(dir).map((v) => v.id);
  const short: [string, string][] = [
    [older.slice(0, 7), newest],
    [older, newest.slice(0, 7)],
  ];
  const read = changesMany(dir, [[older, newest], ...short]);
  expect(read[1]).toEqual(changes(dir, older.slice(0, 7), newest));
  expect(read[2]).toEqual(changes(dir, older, newest.slice(0, 7)));
  expect(read[2]).toEqual(read[0]);
  expect(read[0]?.length).toBeGreaterThan(0);
});

test("a project file that stops reading as one is damaged, and one that reads again repaired (#568)", () => {
  const dir = join(realpathSync.native(mkdtempSync(join(tmpdir(), "mb-many-"))), "Film");
  dirs.push(dirname(dir));
  const file = join(dir, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 }]);
  initProject(dir);
  saveVersion(dir);
  const text = readFileSync(file, "utf8");
  writeFileSync(file, "{ not a project");
  saveVersion(dir);
  writeFileSync(file, text);
  saveVersion(dir);
  const [repaired, damaged] = versions(dir);
  const pairs: [string, string][] = [
    [damaged?.id ?? "", repaired?.id ?? ""],
    [versions(dir)[2]?.id ?? "", damaged?.id ?? ""],
  ];
  const want = [
    [{ text: "The project file was repaired", file: "videos/Film/project.json" }],
    [{ text: "The project file was damaged", file: "videos/Film/project.json" }],
  ];
  expect(changesMany(dir, pairs)).toEqual(want);
  expect(pairs.map(([a, b]) => changes(dir, a, b))).toEqual(want);
});

test("a version holding a folder with its own git reads together, as it does alone", () => {
  const dir = history();
  const inner = join(dir, "plugin");
  mkdirSync(inner);
  git(inner, ["init", "-q"]);
  writeFileSync(join(inner, "x.txt"), "x");
  git(inner, ["add", "x.txt"]);
  git(inner, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "x"]);
  saveVersion(dir);
  const pairs = pairsOf(dir);
  const alone = pairs.map(([from, to]) => changes(dir, from, to));
  expect(alone[0]?.length).toBe(1);
  const spawn = spyOn(Bun, "spawnSync");
  try {
    expect(changesMany(dir, pairs)).toEqual(alone);
    expect(spawn).toHaveBeenCalledTimes(2); // not read again one at a time
  } finally {
    spawn.mockRestore();
  }
});
