import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENGINE_CLI, findRoot } from "../src/root.ts";

const root = mkdtempSync(join(tmpdir(), "mb-root-"));
mkdirSync(join(root, "apps", "daemon", "src"), { recursive: true });
writeFileSync(join(root, ENGINE_CLI), "");
// Where a packed Mac app's executable is, and where the app itself looks (two above app.asar).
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
  expect(findRoot(root, elsewhere)).toBe(root);
  expect(findRoot(elsewhere, exeDir)).toBeUndefined();
});

test("without it, the lookup walks up from the executable", () => {
  expect(findRoot(undefined, exeDir)).toBe(root);
  expect(findRoot("", exeDir)).toBe(root);
});

test("an executable outside any checkout finds none", () => {
  expect(findRoot(undefined, elsewhere)).toBeUndefined();
});
