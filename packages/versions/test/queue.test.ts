import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repoKey, runInRepo, type Steps } from "../src/index.ts";

/** The server's git runs in one repository go one chain at a time (#638). */

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-queue-")));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("chains in one repository never interleave; another repository's don't wait", async () => {
  const a = temp();
  const b = temp();
  const said: string[] = [];
  function* chain(name: string, dir: string): Steps<string> {
    said.push(`${name} starts`);
    yield { dir, args: ["--version"] };
    yield { dir, args: ["--version"] };
    said.push(`${name} ends`);
    return name;
  }
  function* fails(dir: string): Steps<string> {
    yield { dir, args: ["--version"] };
    throw new Error("a step failed");
  }
  const runs = [
    runInRepo(a, chain("first", a)),
    runInRepo(a, fails(a)),
    // The same folder spelled another way is the same queue.
    runInRepo(a.toUpperCase(), chain("second", a)),
    runInRepo(b, chain("elsewhere", b)),
  ];
  const settled = await Promise.allSettled(runs);
  expect(settled.map((s) => (s.status === "fulfilled" ? s.value : String(s.reason)))).toEqual([
    "first",
    "Error: a step failed",
    "second",
    "elsewhere",
  ]);
  // One that failed doesn't hold up the next.
  expect(said.filter((s) => !s.startsWith("elsewhere"))).toEqual([
    "first starts",
    "first ends",
    "second starts",
    "second ends",
  ]);
  expect(said.indexOf("elsewhere starts")).toBeLessThan(said.indexOf("first ends"));
});

test("a folder not made yet has the key it will have once made", () => {
  const parent = temp();
  expect(repoKey(join(parent, "New", "Film"))).toBe(
    repoKey(join(parent.toUpperCase(), "new", "film")),
  );
  expect(repoKey(join(parent, "x", ".."))).toBe(repoKey(parent));
});
