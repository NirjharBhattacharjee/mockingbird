import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit, load, renameOver, save } from "../src/index.ts";

const dirs: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-timeline-file-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("edit makes the project's folders when they're missing (#318)", () => {
  const file = join(temp(), "a", "b", "project.json");
  const out = edit(file, [{ op: "set", size: "1080x1920" }]);
  expect(out).toContain(`Made ${file}.`);
  expect(load(file).created).toBe(false);
  expect(load(file).project.size).toBe("1080x1920");
});

test("edit with no ops on a missing folder still makes the file (#318)", () => {
  const file = join(temp(), "x", "project.json");
  expect(edit(file, [])).toContain(`Made ${file}.`);
  expect(existsSync(file)).toBe(true);
});

test("a parent that is a regular file fails naming the project, with no .tmp left (#318)", () => {
  const dir = temp();
  writeFileSync(join(dir, "afile"), "x");
  const file = join(dir, "afile", "project.json");
  let message = "";
  try {
    edit(file, []);
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain(`Can't save the project to ${file}`);
  expect(message).toContain("a folder on its path is a file");
  expect(message).not.toContain(".tmp");
  expect(message).not.toContain("ENOTDIR");
  expect(readdirSync(dir)).toEqual(["afile"]);
});

test("a field nothing knows says a newer mockingbird may have made the project, once (#1160)", () => {
  const dir = temp();
  const file = join(dir, "project.json");
  for (const body of [{ soon: 1 }, { words: [{ path: "a.mp4", at: 0, word: "x", soon: 1 }] }]) {
    writeFileSync(file, JSON.stringify({ version: 1, ...body }));
    expect(() => load(file)).toThrow(
      /has no soon; it takes .+\. If a newer mockingbird made this project, update this one/,
    );
  }
  // An op's own typo is not the file's: no such sentence.
  writeFileSync(file, JSON.stringify({ version: 1 }));
  expect(() => edit(file, [{ op: "trim", id: "c1", soon: 1 }])).toThrow(/has no soon; it takes/);
  expect(() => edit(file, [{ op: "trim", id: "c1", soon: 1 }])).not.toThrow(/newer/);
});

test("a file saved with the time it had keeps it, unless it has changed since (#964)", () => {
  const file = join(temp(), "project.json");
  save(file, load(file).project);
  utimesSync(file, 1_700_000_000, 1_700_000_000);
  const was = statSync(file);
  save(file, load(file).project, was);
  expect(statSync(file).mtimeMs).toBe(was.mtimeMs);
  // Another process's edit, between the reading and the saving: the file is new, and says so.
  utimesSync(file, 1_700_000_100, 1_700_000_100);
  save(file, load(file).project, was);
  expect(statSync(file).mtimeMs).toBeGreaterThan(1_700_000_100_000);
});

/** A rename that's refused with `code` the first `times` times, and how often it was tried. */
const refused = (times: number, code = "EPERM") => {
  const tried = { count: 0 };
  const rename: typeof renameSync = (from, to) => {
    if (++tried.count <= times) throw Object.assign(new Error(code), { code });
    renameSync(from, to);
  };
  return { tried, rename };
};

test("on Windows a rename refused twice, as while something reads the file, then works (#1237)", () => {
  for (const code of ["EPERM", "EACCES", "EBUSY"]) {
    const file = join(temp(), "project.json");
    const { tried, rename } = refused(2, code);
    save(file, load(file).project, undefined, rename, "win32");
    expect(tried.count).toBe(3);
    expect(load(file).created).toBe(false);
  }
});

test("a rename always refused leaves the old file whole and no temp file (#1237)", () => {
  const dir = temp();
  const file = join(dir, "project.json");
  writeFileSync(file, "old");
  const project = load(join(dir, "none.json")).project;
  const { tried, rename } = refused(Number.POSITIVE_INFINITY);
  expect(() => save(file, project, undefined, rename, "win32")).toThrow("permission denied");
  expect(tried.count).toBe(20);
  expect(readFileSync(file, "utf8")).toBe("old");
  expect(readdirSync(dir)).toEqual(["project.json"]);
});

test("a Mac, Linux and any other error fail at the first try (#1237)", () => {
  const file = join(temp(), "project.json");
  for (const [platform, code] of [
    ["darwin", "EPERM"],
    ["linux", "EBUSY"],
    ["win32", "ENOSPC"],
  ] as const) {
    const { tried, rename } = refused(1, code);
    expect(() => save(file, load(file).project, undefined, rename, platform)).toThrow();
    expect(tried.count).toBe(1);
  }
});

test("renameOver replaces a file that's let go after a moment, as a save does (#1239)", () => {
  const dir = temp();
  writeFileSync(join(dir, "new"), "new");
  writeFileSync(join(dir, "old"), "old");
  const { tried, rename } = refused(2, "EBUSY");
  renameOver(join(dir, "new"), join(dir, "old"), rename, "win32");
  expect(tried.count).toBe(3);
  expect(readFileSync(join(dir, "old"), "utf8")).toBe("new");
  expect(readdirSync(dir)).toEqual(["old"]);
});
