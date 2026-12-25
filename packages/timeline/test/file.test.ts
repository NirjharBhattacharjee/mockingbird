import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit, load, save } from "../src/index.ts";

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
