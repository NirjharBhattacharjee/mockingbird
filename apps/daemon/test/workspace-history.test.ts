import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { initProject, keep, newThread, saveVersion } from "@mockingbird/versions";
import { histories } from "../src/workspace/history.ts";

/** A thread's versions are read from git once for each state of it, not at every fetch (#559). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-history-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("the answer is kept until the thread or its project changes", async () => {
  const project = join(temp(), "Film");
  const file = join(project, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  const mine = join(thread, "videos", "Film", "project.json");
  const history = histories(31);
  const ask = () => history("one", thread, project);

  const first = await ask();
  expect(first.list.length).toBe(1);
  expect(first).toMatchObject({ dirty: false, keeping: { canKeep: false } });
  // Nothing changed: the same answer, not one read again.
  expect(await ask()).toBe(first);

  // Unsaved work in the thread, then a version of it.
  edit(mine, [{ op: "trim", id: "c1", to: 1 }]);
  const unsaved = await ask();
  expect(unsaved).toMatchObject({ dirty: true, keeping: { canKeep: true } });
  saveVersion(thread);
  const saved = await ask();
  expect(saved.list.length).toBe(2);
  expect(saved).toMatchObject({ dirty: false, keeping: { canKeep: true, current: false } });
  expect(await ask()).toBe(saved);

  // Kept: the project changed, and the thread's own version didn't.
  keep(thread, "one");
  const kept = await ask();
  expect(kept.keeping).toEqual({ canKeep: false, current: true });
  expect(kept.inVideo).toBe(kept.list[0]?.id);

  // A file changed by hand in the project's own folder.
  writeFileSync(file, `${JSON.stringify({ version: 1, clips: [] })}\n`);
  expect((await ask()).keeping.current).toBe(false);
});

test("when git can't say what changed, the answer is read again and never kept", async () => {
  const project = join(temp(), "Film");
  const file = join(project, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  // As when git can't be started: the same nothing before a change and after it.
  const history = histories(31, async () => undefined);
  const first = await history("one", thread, project);
  expect(first.list.length).toBe(1);
  edit(join(thread, "videos", "Film", "project.json"), [{ op: "trim", id: "c1", to: 1 }]);
  saveVersion(thread);
  expect((await history("one", thread, project)).list.length).toBe(2);
});

test("a version saved while git was being asked is in the answer", async () => {
  const project = join(temp(), "Film");
  const file = join(project, "videos", "Film", "project.json");
  edit(file, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  let save = false;
  // What git said is from before the save that lands while the server waits for it.
  const history = histories(31, async () => {
    if (save) {
      edit(join(thread, "videos", "Film", "project.json"), [{ op: "trim", id: "c1", to: 1 }]);
      saveVersion(thread);
    }
    return "# branch.oid as it was\n";
  });
  expect((await history("one", thread, project)).list.length).toBe(1);
  save = true;
  expect((await history("one", thread, project)).list.length).toBe(2);
});
