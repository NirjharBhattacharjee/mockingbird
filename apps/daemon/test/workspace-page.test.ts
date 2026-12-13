import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stale } from "../src/workspace/page.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("the page is built again when its source changed after the build (#559)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-page-"));
  dirs.push(dir);
  const index = join(dir, "dist", "index.html");
  const src = join(dir, "src");
  const deep = join(src, "components", "app.tsx");
  mkdirSync(join(src, "components"), { recursive: true });
  writeFileSync(deep, "");
  const at = (file: string, seconds: number) => utimesSync(file, seconds, seconds);
  at(deep, 1000);

  // No page yet.
  expect(stale(index, [src])).toBe(true);
  mkdirSync(join(dir, "dist"));
  writeFileSync(index, "");
  at(index, 2000);
  expect(stale(index, [src, join(dir, "no-such-file")])).toBe(false);
  // New code came in after the build, as a checkout's does.
  at(deep, 3000);
  expect(stale(index, [src])).toBe(true);
});
