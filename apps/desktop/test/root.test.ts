import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENGINE_CLI, findRoot } from "../src/root.ts";

const root = mkdtempSync(join(tmpdir(), "mb-root-"));
mkdirSync(join(root, "apps", "daemon", "src"), { recursive: true });
writeFileSync(join(root, ENGINE_CLI), "");
// Where a packed Mac app's executable is.
const exeDir = join(
  root,
  "apps",
  "desktop",
  "out",
  "mac-arm64",
  "mockingbird.app",
  "Contents",
  "MacOS",
);
mkdirSync(exeDir, { recursive: true });
const elsewhere = mkdtempSync(join(tmpdir(), "mb-elsewhere-"));

test("MOCKINGBIRD_ROOT names the checkout, and a wrong one finds nothing", () => {
  expect(findRoot(root, join(elsewhere, "x"))).toBe(root);
  expect(findRoot(elsewhere, join(exeDir, "x"))).toBeUndefined();
});

test("without it, the lookup walks up from the executable", () => {
  expect(findRoot(undefined, join(exeDir, "mockingbird"))).toBe(root);
  expect(findRoot("", join(exeDir, "mockingbird"))).toBe(root);
});

test("an executable outside any checkout finds none", () => {
  expect(findRoot(undefined, join(elsewhere, "mockingbird"))).toBeUndefined();
});

test("on an AppImage the walk starts at the AppImage file, not its temporary mount", () => {
  const mount = join(elsewhere, "tmp.mount", "mockingbird");
  const appImage = join(root, "apps", "desktop", "out", "mockingbird-0.0.0-linux-x86_64.AppImage");
  expect(findRoot(undefined, mount)).toBeUndefined();
  expect(findRoot(undefined, mount, appImage)).toBe(root);
});
