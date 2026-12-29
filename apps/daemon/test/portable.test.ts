import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { initProject, newThread, saveVersion } from "@mockingbird/versions";
import { portable } from "../src/project/thread.ts";

/** `portable` asks git for a thread's project folder once, not once for each path (#585). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-portable-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  delete process.env.MOCKINGBIRD_THREAD;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The git runs `f` makes, and what it gave. */
function counted<T>(f: () => T): { runs: number; value: T } {
  const real = Bun.spawnSync;
  let runs = 0;
  Bun.spawnSync = ((...a: Parameters<typeof real>) => {
    const cmd = a[0] as unknown as string[];
    if (cmd.includes("-C")) runs++; // not the look for a git, which is once
    return real(...a);
  }) as typeof real;
  try {
    const value = f();
    return { runs, value };
  } finally {
    Bun.spawnSync = real;
  }
}

test("absolute sources outside the thread keep their path, with one git run for them all", () => {
  const project = join(temp(), "Film");
  mkdirSync(join(project, "footage"), { recursive: true });
  writeFileSync(join(project, "footage", "talk.mp4"), "talk");
  const file = join(project, "project.json");
  edit(file, [{ op: "add", type: "clip", path: "footage/talk.mp4", from: 0, to: 2 }]);
  initProject(project);
  saveVersion(project);
  const thread = newThread(project, "one", join(temp(), "threads"));
  const mine = join(thread, "project.json");
  const outside = temp();
  const paths = Array.from({ length: 5 }, (_, i) => {
    const p = join(outside, `clip${i}.mp4`);
    writeFileSync(p, `clip ${i}`);
    return p;
  });
  process.env.MOCKINGBIRD_THREAD = thread;
  const { runs, value } = counted(() => [
    ...paths.map((p) => portable(mine, p)),
    // The project folder's own footage is the thread's link to it.
    portable(mine, join(project, "footage", "talk.mp4")),
    ...paths.map((p) => portable(mine, p)),
  ]);
  expect(value).toEqual([...paths, "footage/talk.mp4", ...paths]);
  expect(runs).toBeLessThanOrEqual(1);
});

test("a thread git can't say the project of is asked again next time", () => {
  const thread = join(temp(), "not-git");
  mkdirSync(thread);
  const elsewhere = join(temp(), "a.mp4");
  writeFileSync(elsewhere, "a");
  process.env.MOCKINGBIRD_THREAD = thread;
  const { runs, value } = counted(() => [
    portable(join(thread, "project.json"), elsewhere),
    portable(join(thread, "project.json"), elsewhere),
  ]);
  expect(value).toEqual([elsewhere, elsewhere]);
  expect(runs).toBe(2);
});
