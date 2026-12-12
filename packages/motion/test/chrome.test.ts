import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { launchChrome, readable } from "../src/chrome.ts";

const dir = mkdtempSync(join(tmpdir(), "readable-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const own = join(dir, "own");
mkdirSync(join(own, "sub"), { recursive: true });
mkdirSync(join(dir, "own2"));
for (const f of [join(own, "sub", "in.txt"), join(dir, "own2", "x.txt"), join(dir, "secret.txt")]) {
  writeFileSync(f, "x");
}
const url = (path: string) => pathToFileURL(path).href;
const ownUrl = url(own);

test("a file in the folder or below it is readable (#312)", () => {
  expect(readable(url(join(own, "sub", "in.txt")), [own])).toBe(true);
  expect(readable(url(join(own, "missing.txt")), [own])).toBe(true);
});

test("a file outside every folder isn't, however the URL gets there (#312)", () => {
  expect(readable(url(join(dir, "secret.txt")), [own])).toBe(false);
  expect(readable(`${ownUrl}/../secret.txt`, [own])).toBe(false);
  expect(readable(`${ownUrl}/%2e%2e/secret.txt`, [own])).toBe(false);
  expect(readable(`${ownUrl}/..%2fsecret.txt`, [own])).toBe(false);
  // A sibling whose name starts with the folder's isn't inside it.
  expect(readable(url(join(dir, "own2", "x.txt")), [own])).toBe(false);
  expect(readable(url(join(dir, "own2", "x.txt")), [own, join(dir, "own2")])).toBe(true);
});

test.skipIf(process.platform === "win32")("a symlink inside can't lead out (#312)", () => {
  const link = join(own, "link.txt");
  symlinkSync(join(dir, "secret.txt"), link);
  expect(readable(url(link), [own])).toBe(false);
  expect(readable(url(link), [dir])).toBe(true);
});

test("only a local file, and any one when no folders are given (#157)", () => {
  expect(readable(url(join(dir, "secret.txt")))).toBe(true);
  expect(readable("file://127.0.0.1/etc/hosts")).toBe(false);
  expect(readable("http://127.0.0.1/", [own])).toBe(false);
  expect(readable("not a url", [own])).toBe(false);
});

test("a Chrome that isn't there is named, with the next step (#518)", async () => {
  const missing = join(dir, "no-such-chrome");
  const error = await launchChrome(missing).catch((e: Error) => e);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain(missing);
  expect((error as Error).message).toContain("mockingbird setup");
  expect((error as Error).message).toContain("MOCKINGBIRD_CHROME");
});
