import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { git, unsaved, type Version, versions } from "../src/git.ts";
import { initProject, keep, keeping, newThread, saveVersion } from "../src/index.ts";
import { headOf, threadDir } from "../src/threads.ts";

/** One `keeping()` answers what `keeping()` and `inVideo()` did apart, with fewer git runs (#585). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-keeping-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// The two functions as they were before #585, to compare with.
const tree = (dir: string) => git(dir, ["rev-parse", "-q", "--verify", "HEAD^{tree}"]).out.trim();
function own(dir: string, main: string, dirty: boolean): boolean {
  if (dirty) return true;
  const mine = headOf(dir);
  const top = headOf(main);
  return !!mine && !(top && git(main, ["merge-base", "--is-ancestor", mine, top]).ok);
}
function oldKeeping(dir: string) {
  const dirty = unsaved(dir);
  const main = threadDir(dir, "");
  if (!own(dir, main, dirty)) return { canKeep: false, current: false };
  const top = tree(main);
  if (!dirty && tree(dir) === top && !unsaved(main)) return { canKeep: false, current: true };
  const had = new Set(git(dir, ["log", "--format=%T"]).out.split("\n"));
  const replaces: Version | undefined = top && !had.has(top) ? versions(main, 1)[0] : undefined;
  return { canKeep: true, current: false, ...(replaces && { replaces }) };
}
function oldInVideo(dir: string): string | undefined {
  const main = threadDir(dir, "");
  const top = tree(main);
  if (!top || unsaved(main)) return;
  const log = git(dir, ["log", "--format=%T %H"]).out.split("\n");
  return log.find((l) => l.startsWith(`${top} `))?.slice(top.length + 1);
}
const same = (dir: string) => {
  const was = oldInVideo(dir);
  expect(keeping(dir)).toEqual({ keeping: oldKeeping(dir), ...(was && { inVideo: was }) });
};

test("keeping() says what the two old functions said, in every state a thread goes through", () => {
  const dir = join(temp(), "Film");
  mkdirSync(dir);
  const file = join(dir, "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 }]);
  initProject(dir);
  same(dir); // no history at all, unsaved work
  const home = join(temp(), "threads");
  const a = newThread(dir, "a", home);
  same(a); // the project's first version is an empty one
  same(dir);
  saveVersion(dir);
  const b = newThread(dir, "b", home);
  same(b); // nothing of its own
  const mine = join(b, "project.json");
  edit(mine, [{ op: "trim", id: "c1", to: 2 }]);
  same(b); // unsaved work
  expect(unsaved(b)).toBe(true); // a run with no index lock says the same
  saveVersion(b);
  expect(unsaved(b)).toBe(false);
  same(b); // a version of its own
  keep(b, "B");
  same(b); // kept: the video's current edit
  same(dir);
  const c = newThread(dir, "c", home);
  edit(join(c, "project.json"), [{ op: "remove", id: "c1" }]);
  saveVersion(c);
  keep(c, "C");
  same(b); // another thread's kept edit replaced it
  same(c);
  edit(file, [{ op: "add", type: "text", text: "X", from: 0, to: 1 }]);
  same(c); // unsaved work in the project
  same(b);
  same(a);
});
