import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit, load } from "../src/index.ts";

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
