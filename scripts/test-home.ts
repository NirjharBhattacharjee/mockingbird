// Preloaded by `bun test` (bunfig.toml). A render trims the cache under
// MOCKINGBIRD_HOME, so unit tests get a throwaway one, never ~/.mockingbird
// (#586). Integration runs keep theirs, named here because mockingbirdHome()
// refuses the default under a test runner (#841): their tests find the models there.
import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

if (process.env.MOCKINGBIRD_INTEGRATION) {
  process.env.MOCKINGBIRD_HOME ??= join(homedir(), ".mockingbird");
} else {
  const home = mkdtempSync(join(tmpdir(), "mb-test-home-"));
  process.env.MOCKINGBIRD_HOME = home;
  afterAll(() => rmSync(home, { recursive: true, force: true }));
}
