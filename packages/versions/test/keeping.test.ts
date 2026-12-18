import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { unsaved, versions } from "../src/git.ts";
import { initProject, keep, keeping, newThread, saveVersion } from "../src/index.ts";
import { headOf } from "../src/threads.ts";

/** One `keeping()` answers whether a thread has something to keep, and which version the video is (#585). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-keeping-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** What keeping() answers for `dir`: whether to offer keeping, and the version the video is. */
/** `keeping`'s answer without `top` and its time, the project's latest version, which these don't follow. */
const kept = (dir: string) => {
  const { top, topTime, ...k } = keeping(dir);
  return k;
};
const says = (dir: string, canKeep: boolean, current: boolean, inVideo?: string) =>
  expect(kept(dir)).toEqual({ keeping: { canKeep, current }, ...(inVideo && { inVideo }) });
/** As `says`, for a thread whose keeping would replace what another thread, "C", has since kept. */
function replaced(dir: string, project: string) {
  const top = versions(project, 1)[0];
  expect(top?.title).toBe("Kept: C");
  expect(kept(dir)).toEqual({ keeping: { canKeep: true, current: false, replaces: top } });
}

// About 200 git runs: a few seconds on a loaded machine, too near bun's 5 s default (#599).
test("keeping() in every state a thread goes through", () => {
  const dir = join(temp(), "Film");
  mkdirSync(dir);
  const file = join(dir, "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 }]);
  initProject(dir);
  says(dir, true, false); // no history at all, unsaved work
  const home = join(temp(), "threads");
  const a = newThread(dir, "a", home);
  says(a, false, false); // the project's first version is an empty one
  says(dir, true, false);
  saveVersion(dir);
  const b = newThread(dir, "b", home);
  const start = headOf(b);
  says(b, false, false, start); // nothing of its own
  const mine = join(b, "project.json");
  edit(mine, [{ op: "trim", id: "c1", to: 2 }]);
  says(b, true, false, start); // unsaved work
  expect(unsaved(b)).toBe(true); // a run with no index lock says the same
  saveVersion(b);
  expect(unsaved(b)).toBe(false);
  says(b, true, false, start); // a version of its own
  keep(b, "B");
  says(b, false, true, headOf(b)); // kept: the video's current edit
  says(dir, false, false, headOf(dir));
  const c = newThread(dir, "c", home);
  edit(join(c, "project.json"), [{ op: "remove", id: "c1" }]);
  saveVersion(c);
  keep(c, "C");
  replaced(b, dir); // another thread's kept edit replaced it
  says(c, false, true, headOf(c));
  edit(file, [{ op: "add", type: "text", text: "X", from: 0, to: 1 }]);
  says(c, true, false); // unsaved work in the project
  replaced(b, dir);
  says(a, false, false);
}, 30_000);
