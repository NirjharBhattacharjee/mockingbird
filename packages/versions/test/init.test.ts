import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../src/git.ts";
import { initProject, projectId, projectOf, saveNow } from "../src/index.ts";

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
