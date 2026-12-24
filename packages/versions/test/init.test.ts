import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../src/git.ts";
import { initProject, projectId, projectOf, saveNow, shared } from "../src/index.ts";

/** A new project's own git settings, written to its config in one go (#570). */

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("a new project's settings read back as set, a path with quotes, line breaks or backslashes too", () => {
  const parent = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-init-")));
  dirs.push(parent);
  // Windows has no quote or line break in a folder name; its paths' own backslashes are the case there.
  const name = process.platform === "win32" ? "Film" : 'my "best"\nfilm';
  const dir = join(parent, name);
  mkdirSync(dir);
  const top = initProject(dir);
  const get = (key: string) => git(top, ["config", "--get", key]).out.trim();
  expect(get("core.hooksPath")).toBe(join(top, ".git", "mockingbird-no-hooks"));
  expect([get("user.name"), get("user.email"), get("commit.gpgsign")]).toEqual([
    "mockingbird",
    "mockingbird@localhost",
    "false",
  ]);
  expect(projectId(top)).toMatch(/^[0-9a-f]{8}$/);
  expect(projectOf(top)).toBe(top);
  // A save needs the identity, and runs none of the user's hooks.
  writeFileSync(join(top, "notes.json"), "{}");
  expect(saveNow(top, "first")).toBeTruthy();
});

test("a save is six git runs however many files changed, the first one too (#619)", () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-init-")));
  dirs.push(dir);
  const top = initProject(dir);
  for (const n of ["a", "b", "c"]) writeFileSync(join(top, `${n}.css`), n);
  const runs = spyOn(Bun, "spawnSync");
  try {
    // Finding the project (2), ls-files, add, diff and commit: a style's text is never read.
    expect(saveNow(top, "first")).toBe("first");
    expect(runs).toHaveBeenCalledTimes(6);
    runs.mockClear();
    writeFileSync(join(top, "a.css"), "a, again");
    rmSync(join(top, "b.css"));
    writeFileSync(join(top, "d.css"), "d");
    expect(saveNow(top, "second")).toBe("second");
    expect(runs).toHaveBeenCalledTimes(6);
    runs.mockClear();
    expect(saveNow(top)).toBeUndefined(); // nothing changed: no commit
    expect(runs).toHaveBeenCalledTimes(5);
  } finally {
    runs.mockRestore();
  }
  expect(git(top, ["log", "-1", "--format=%b"]).out.trim().split("\n")).toEqual([
    "- A style changed",
    "- A style removed",
    "- A style added",
  ]);
});

test("a folder with its own git beside an edit doesn't stop the save, and isn't read as text", () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-init-")));
  dirs.push(dir);
  const top = initProject(dir);
  writeFileSync(join(top, "a.css"), "a");
  saveNow(top, "first");
  // `add -A` stages a folder holding its own `.git` as a link to a commit this project hasn't got.
  const inner = join(top, "plugin");
  mkdirSync(inner);
  git(inner, ["init", "-q"]);
  writeFileSync(join(inner, "x.txt"), "x");
  git(inner, ["add", "x.txt"]);
  git(inner, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "x"]);
  writeFileSync(join(top, "a.css"), "a, again");
  expect(saveNow(top)).toBe("A style changed, A file added");
  expect(git(top, ["status", "--porcelain"]).out.trim()).toBe("");
});

test("on a drive with no inodes, only the shared folders themselves are refused (#1143)", () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-init-")));
  dirs.push(home);
  const desktop = join(home, "Desktop");
  const film = join(desktop, "Film");
  mkdirSync(film, { recursive: true });
  // What some network drives say: every folder is inode 0.
  const zero = ((path: string) =>
    Object.assign(statSync(path, { bigint: true }), { ino: 0n })) as unknown as typeof statSync;
  expect([shared(desktop, zero, home), shared(film, zero, home)]).toEqual([true, false]);
});
