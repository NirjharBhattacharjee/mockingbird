import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { initProject, keep, newThread, saveNow, versions } from "../src/index.ts";

/** What a thread needs from its project to start (#559). */

const dirs: string[] = [];
const temp = () => {
  // The native one: on Windows it expands a short (8.3) temp path, as git does.
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-start-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("a folder with footage and no edit yet starts a thread, and another after the first saved", () => {
  const dir = join(temp(), "Trip");
  mkdirSync(join(dir, "footage"), { recursive: true });
  writeFileSync(join(dir, "footage", "clip.mp4"), "not really a video");
  initProject(dir);
  expect(saveNow(dir, "Added to mockingbird")).toBeUndefined(); // footage isn't versioned
  expect(versions(dir)).toEqual([]);

  const home = temp();
  const one = newThread(dir, "t-1", home);
  const file = join(one, "videos", "Trip", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "../../footage/clip.mp4", from: 0, to: 1 }]);
  const first = saveNow(one) ?? "";
  expect(first).toStartWith("Clip 1 added");

  // The second starts from the project's edit, which is still empty, not from the first one's.
  const two = newThread(dir, "t-2", home);
  expect(existsSync(join(two, "footage", "clip.mp4"))).toBe(true);
  expect(existsSync(join(two, "videos"))).toBe(false);
  expect(versions(two).map((v) => v.title)).toEqual(["Added to mockingbird"]);
  expect(versions(one).map((v) => v.title)).toEqual([first, "Added to mockingbird"]);

  keep(one, "First cut");
  expect(versions(dir).map((v) => v.title)).toEqual(["Kept: First cut", "Added to mockingbird"]);
});
