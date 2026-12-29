import { afterEach, beforeEach, expect, type Mock, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  eachObject,
  goBack,
  initProject,
  libraryFolders,
  newThread,
  projectOf,
  savedHolding,
  saveNow,
  saveVersion,
  threads,
  tidy,
  unsaved,
  versions,
} from "../src/index.ts";
import { NoGit } from "../src/told.ts";

/** With no git to run, what needs none goes on, and the rest says what to install (#1361). */

/** Where git is looked for: the last two on Windows. */
const PLACES = ["PATH", "ProgramFiles", "LOCALAPPDATA"];
const was = PLACES.map((name) => [name, process.env[name]] as const);
const dirs: string[] = [];
let log: Mock<typeof console.error>;
beforeEach(() => {
  log = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  for (const [name, value] of was) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  log.mockRestore();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-no-git-")));
  dirs.push(d);
  return d;
};
const noGit = () => {
  const none = temp();
  for (const name of PLACES) process.env[name] = none;
};
/** A project with a version. */
function project() {
  const dir = join(temp(), "Film");
  mkdirSync(join(dir, "footage"), { recursive: true });
  initProject(dir);
  writeFileSync(join(dir, "project.json"), "{}");
  saveNow(dir, "one");
  return dir;
}

test("an edit in no project saves nothing and says nothing", () => {
  const dir = temp();
  writeFileSync(join(dir, "project.json"), "{}");
  noGit();
  expect(saveVersion(dir)).toBeUndefined();
  expect(log).not.toHaveBeenCalled();
});

test("an edit to a project's video goes on, and its page still draws", () => {
  const dir = project();
  noGit();
  expect(saveVersion(dir)).toBeUndefined();
  expect(String(log.mock.calls[0]?.[0])).toContain("Projects and versions need");
  expect(libraryFolders(temp())).toEqual([]);
  expect(() => libraryFolders(dir)).not.toThrow();
});

test("everything that needs it says what to install", async () => {
  const dir = project();
  const id = versions(dir).at(-1)?.id ?? "";
  noGit();
  for (const run of [
    () => versions(dir),
    () => saveNow(dir),
    () => goBack(dir, id),
    () => threads(dir),
    () => unsaved(dir),
    () => projectOf(dir),
    () => newThread(dir, "one", temp()),
  ]) {
    expect(run).toThrow(NoGit);
  }
  await expect(savedHolding([dir], ["logo"])).rejects.toBeInstanceOf(NoGit);
  await expect(eachObject(dir, () => {})).rejects.toBeInstanceOf(NoGit);
});

test("nothing is tidied, and the log has no line of it", async () => {
  const dir = project();
  noGit();
  await tidy(dir);
  expect(log).not.toHaveBeenCalled();
});
