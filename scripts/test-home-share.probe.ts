// Run by test-home-share.test.ts as an integration run (never by `bun test` itself: the name has no .test).
// It prints what its throwaway home holds, then the preload removes the home.
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

test("the home is a throwaway that shares the models", () => {
  const home = process.env.MOCKINGBIRD_HOME as string;
  expect(home).toContain("mb-test-home-");
  expect(readFileSync(join(home, "models", "m.bin"), "utf8")).toBe("model");
  expect(readFileSync(join(home, "bin", "chrome", "x"), "utf8")).toBe("chrome");
  expect(existsSync(join(home, "data.db"))).toBe(false);
  expect(existsSync(join(home, "cache"))).toBe(false);
  writeFileSync(join(home, "models", "added.bin"), "new");
  console.error(`HOME=${home}`);
  console.error(`LISTING=${readdirSync(home).sort().join(",")}`);
});
