import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  initProject,
  kept,
  newThread,
  ownCopySteps,
  putThreadsBack,
  removeAll,
  runSync,
  saveVersion,
  threads,
} from "../src/index.ts";

/**
 * A project kept on an exFAT drive, as footage often is. A Mac keeps a file's details in a `._` file
 * beside it there, which goes with the file, and Bun's own recursive delete stops at that (#1370).
 */
describe.skipIf(process.platform !== "darwin")("on an exFAT drive", () => {
  let dir = "";
  const at = (...names: string[]) => join(dir, ...names);
  const run = (...args: string[]) => {
    const p = Bun.spawnSync(args, { stderr: "pipe" });
    if (p.exitCode !== 0) throw new Error(`${args[0]}: ${p.stderr}`);
  };
  /** Gives every file in `folder` a detail to keep, as macOS does by itself for some. */
  function detailed(folder: string) {
    const files = readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && !f.name.startsWith("._"))
      .map((f) => join(f.parentPath, f.name));
    run("xattr", "-w", "mockingbird.test", "1", ...files);
  }

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-exfat-")));
    mkdirSync(at("disk"));
    const made = ["-size", "20m", "-fs", "ExFAT", "-volname", "MB", at("disk.dmg")];
    run("hdiutil", "create", "-quiet", ...made);
    run("hdiutil", "attach", "-quiet", "-nobrowse", "-mountpoint", at("disk"), at("disk.dmg"));
  }, 60_000);
  afterAll(() => {
    run("hdiutil", "detach", "-quiet", "-force", at("disk"));
    removeAll(dir);
  });

  test("a folder goes with everything in it", () => {
    const folder = at("disk", "some");
    mkdirSync(join(folder, "in"), { recursive: true });
    for (const name of ["a", "b", "in/c", "in/d"]) writeFileSync(join(folder, name), "x");
    detailed(folder);
    expect(readdirSync(folder)).toContain("._a");
    removeAll(folder);
    expect(existsSync(folder)).toBe(false);
  });

  test("a copy of a project never gets the original's threads", () => {
    const project = at("disk", "Trip");
    mkdirSync(project);
    writeFileSync(join(project, "project.json"), "{}");
    initProject(project);
    saveVersion(project);
    for (const name of ["one", "two"]) newThread(project, name, at("threads"));
    const copy = at("disk", "Copy");
    cpSync(project, copy, { recursive: true });
    detailed(join(copy, ".git", "worktrees"));

    const opened = kept(copy);
    runSync(ownCopySteps(copy));
    opened.done();
    putThreadsBack(copy); // as the next open starts
    expect(threads(copy).map((t) => t.dir)).toEqual([copy]);
    expect(threads(project).length).toBe(3);
  }, 30_000);
});
