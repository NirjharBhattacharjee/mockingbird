import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { initProject, newThread, savedHolding, saveNow } from "../src/index.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("a project's and its threads' versions are searched once, without blocking (#440)", async () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-saved-")));
  dirs.push(root);
  const dir = join(root, "P");
  mkdirSync(dir);
  const clip = (path: string) => ({ op: "add", type: "clip", path, from: 0, to: 1 }) as const;
  edit(join(dir, "project.json"), [clip("a.mp4")]);
  initProject(dir);
  const threads = ["one", "two"].map((n) => newThread(dir, n, join(root, "threads")));
  // Only the second thread ever saved the name.
  edit(join(threads[1] as string, "project.json"), [clip("logo.png")]);
  saveNow(threads[1] as string, "With the logo");
  const spawn = spyOn(Bun, "spawn");
  try {
    const found = savedHolding([dir, ...threads], ["LOGO"]);
    expect(found).toBeInstanceOf(Promise);
    expect((await found).map((f) => f.file)).toEqual(["project.json"]);
    const greps = spawn.mock.calls.filter(([cmd]) => (cmd as string[]).includes("grep"));
    expect(greps.length).toBe(1);
  } finally {
    spawn.mockRestore();
  }
});

test("the same file saved at two paths is found at each, a path with a quote too (#440)", async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-saved-")));
  dirs.push(dir);
  const json = JSON.stringify({ path: "../../footage/spare.mp4" });
  // Windows file names can't hold a quote, so only the quote itself is left out there.
  const film = process.platform === "win32" ? "Film One" : 'Film"One';
  mkdirSync(join(dir, "videos", film), { recursive: true });
  writeFileSync(join(dir, "project.json"), json);
  writeFileSync(join(dir, "videos", film, "project.json"), json);
  initProject(dir);
  saveNow(dir, "Both");
  const found = await savedHolding([dir], ["spare"]);
  expect(found.map((f) => f.file).sort()).toEqual(["project.json", `videos/${film}/project.json`]);
  expect(found.every((f) => f.text === json)).toBe(true);
});

// It found nothing here once, as a project whose git can't read its versions can't go back to one
// either (#440). But git can be back tomorrow, and the file would be gone (#1355). The library
// still lists: that asks no git (`workspace-git-fails.test.ts`).
test("with no git to run, that's said, and nothing isn't what was found (#1355)", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-saved-")));
  dirs.push(dir);
  const spawn = spyOn(Bun, "spawn").mockImplementation(() => {
    throw new Error('Executable not found in $PATH: "git"');
  });
  try {
    await expect(savedHolding([dir], ["logo"])).rejects.toThrow("couldn't read the versions");
  } finally {
    log.mockRestore();
    spawn.mockRestore();
  }
});
