// Run by test-home.test.ts from each package's folder, never by `bun test` itself (the name has no .test).
import { expect, test } from "bun:test";
import { mockingbirdHome } from "../apps/daemon/src/runtime.ts";

test("the default home is refused", () => {
  expect(process.env.MOCKINGBIRD_HOME).toBeUndefined();
  expect(() => mockingbirdHome()).toThrow("repo root");
});
