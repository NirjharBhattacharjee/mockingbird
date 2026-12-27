import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import {
  initProject,
  keep,
  keeping,
  newThread,
  removeThread,
  saveVersion,
  versions,
} from "../src/index.ts";

/** A clip a keep copied into the project, and the same name made again (#989). */

setDefaultTimeout(20_000);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// At the project's top, where a thread gets a link to the file itself.
const project = () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-kept-clips-")));
  dirs.push(root);
  const dir = join(root, "Shots");
  mkdirSync(dir);
  edit(join(dir, "project.json"), [{ op: "add", type: "text", text: "s", from: 0, to: 1 }]);
  initProject(dir);
  saveVersion(dir);
  const thread = (name: string) => newThread(dir, name, join(root, "threads"));
  return { dir, thread, t: thread("one") };
};
const play = (dir: string, path: string) =>
  edit(join(dir, "project.json"), [{ op: "add", type: "insert", path, from: 0, to: 1 }]);
const read = (path: string) => readFileSync(path, "utf8");
const playsIn = (dir: string) => JSON.parse(read(join(dir, "project.json"))).inserts[0].path;

/** A Windows account without the right to link a file: only folders, as junctions. */
function noFileLinks<T>(run: () => T): T {
  const { symlinkSync } = fs;
  const spy = spyOn(fs, "symlinkSync").mockImplementation((from, to, type) => {
    if (type === "file") throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    symlinkSync(from, to, type);
  });
  try {
    return run();
  } finally {
    spy.mockRestore();
  }
}

describe.each([
  ["with links", <T>(run: () => T) => run()],
  ["without the right to link a file", noFileLinks],
])("a kept clip, %s", (_name, how) => {
  test("can't be written over from another thread, which can still be deleted", async () => {
    const { dir, thread, t } = project();
    writeFileSync(join(t, "title.mp4"), "red");
    play(t, "title.mp4");
    keep(t, "Red");
    const two = how(() => thread("two"));
    // What `ffmpeg -y`, `cp` and `>` do.
    expect(() => writeFileSync(join(two, "title.mp4"), "blue")).toThrow();
    expect(read(join(dir, "title.mp4"))).toBe("red");
    await removeThread(dir, "two");
    expect(existsSync(two)).toBe(false);
    // Deleting the thread left the project's read-only.
    expect(lstatSync(join(dir, "title.mp4")).mode & 0o222).toBe(0);
  });
});

test("made again in its own thread, it's kept, and the earlier version still plays the old one", () => {
  const { dir, t } = project();
  writeFileSync(join(t, "title.mp4"), "red");
  play(t, "title.mp4");
  keep(t, "Red");
  writeFileSync(join(t, "title.mp4"), "blue!");
  expect(keeping(t).keeping).toMatchObject({ canKeep: true, again: ["title.mp4"] });
  expect(keep(t, "Blue")).toBe("Kept: Blue");
  expect(read(join(dir, playsIn(dir)))).toBe("blue!");
  expect(read(join(dir, "title.mp4"))).toBe("red");
  expect(versions(dir)[1]?.title).toBe("Kept: Red");
});

test("a keep that fails halfway leaves no file behind, even of a read-only clip", () => {
  const { dir, t } = project();
  writeFileSync(join(t, "title.mp4"), "red", { mode: 0o444 });
  writeFileSync(join(t, "next.mp4"), "next");
  play(t, "title.mp4");
  play(t, "next.mp4");
  const { openSync } = fs;
  const spy = spyOn(fs, "openSync").mockImplementation(((path: string, ...rest: [string]) => {
    if (path === join(dir, "next.mp4")) {
      expect(existsSync(join(dir, "title.mp4"))).toBe(true);
      throw new Error("the disk is full");
    }
    return openSync(path, ...rest);
  }) as never);
  // Nor by sharing the space (#1077).
  const { copyFileSync } = fs;
  const clone = spyOn(fs, "copyFileSync").mockImplementation((from, to, mode) => {
    if (to === join(dir, "next.mp4")) throw new Error("the disk is full");
    copyFileSync(from, to, mode);
  });
  try {
    expect(() => keep(t, "Red")).toThrow("so nothing was changed.");
  } finally {
    spy.mockRestore();
    clone.mockRestore();
  }
  expect(existsSync(join(dir, "title.mp4"))).toBe(false);
  expect(existsSync(join(dir, "next.mp4"))).toBe(false);
});
