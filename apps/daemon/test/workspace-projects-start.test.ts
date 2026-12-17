import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { newThread } from "@mockingbird/versions";
import { adoptProject } from "../src/workspace/adopt.ts";
import { createProject, threadsHome, workspaceDb } from "../src/workspace/projects.ts";

/** Starting a project and its first threads, as the QA pass of #559 found them broken. */

const dirs: string[] = [];
const temp = () => {
  // The native one: on Windows it expands a short (8.3) temp path, as git does.
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-start-")));
  dirs.push(d);
  return d;
};
/** Every database a test opened: closed even when a check failed, so Windows can remove its folder. */
const open: { close(): void }[] = [];
const db = (home: string) => {
  const ws = workspaceDb(home);
  open.push(ws);
  return ws;
};
/** A repository of someone's own, with nothing saved in it. */
const repository = (dir: string) => Bun.spawnSync(["git", "init", "-q", dir]);
afterEach(() => {
  for (const ws of open.splice(0)) ws.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// Windows keeps a whole path to 260 characters, so a name this long isn't a folder there at all.
test.skipIf(process.platform === "win32")(
  "a project with the longest name a folder takes can start threads",
  () => {
    const home = temp();
    // The threads' folder is the project's name and its id: 9 bytes more than the name.
    const p = createProject(db(home), `Q${"w".repeat(254)}`, temp());
    const dir = newThread(p.dir, "t-1", threadsHome(home));
    expect(existsSync(join(dir, "videos", p.name, "project.json"))).toBe(true);
  },
);

test("a folder that holds projects is never made one, and nothing is written into it", () => {
  const home = temp();
  const ws = db(home);
  const parent = temp();
  const one = createProject(ws, "One", parent);
  const HOLDS = "already has projects in it. Open one of them instead.";
  expect(() => adoptProject(ws, parent)).toThrow(HOLDS);
  expect(existsSync(join(parent, ".git"))).toBe(false);
  // Made one, it would be the project every new one in that folder is refused for being inside.
  expect(createProject(ws, "Two", parent).name).toBe("Two");
  // Where mockingbird keeps the threads, and its own folder around that, hold projects' edits too.
  newThread(one.dir, "t-1", threadsHome(home));
  for (const folder of [threadsHome(home), home]) {
    expect(() => adoptProject(ws, folder)).toThrow(HOLDS);
    expect(existsSync(join(folder, ".git"))).toBe(false);
  }
  expect(ws.projects().map((p) => p.name)).toEqual(["Two", "One"]);
  // A project in the list is found however deep it is, past where the folders are looked through.
  const far = temp();
  createProject(ws, "Deep", join(far, "a", "b", "c"));
  expect(() => adoptProject(ws, far)).toThrow(HOLDS);
  expect(existsSync(join(far, ".git"))).toBe(false);
});

test("a folder that couldn't be made a project is left as it was", () => {
  const ws = db(temp());
  // A repository of someone's own inside it, with nothing saved yet, is what stops the first version.
  const folder = join(temp(), "Trip");
  mkdirSync(join(folder, "notes"), { recursive: true });
  repository(join(folder, "notes"));
  expect(() => adoptProject(ws, folder)).toThrow("couldn't keep versions there");
  expect(readdirSync(folder)).toEqual(["notes"]);
  // And a new project that can't be made leaves no folder with its name taken.
  const own = temp();
  repository(own);
  expect(() => createProject(ws, "Film", own)).toThrow("inside another repository");
  expect(readdirSync(own)).toEqual([".git"]);
  expect(ws.projects()).toEqual([]);
});

test("a typed ~ is the home folder, as a shell reads it", () => {
  const ws = db(temp());
  // Nothing is made in the real home: a folder that isn't there says where it was looked for.
  const gone = join(homedir(), "mb-no-such-folder-559");
  expect(() => adoptProject(ws, "~/mb-no-such-folder-559")).toThrow(`${gone} isn't a folder.`);
  // Only at the start, and only on its own: ~name is someone else's home, which isn't read.
  expect(() => adoptProject(ws, "~mb-559/x")).toThrow("~mb-559/x isn't a folder.");
});
