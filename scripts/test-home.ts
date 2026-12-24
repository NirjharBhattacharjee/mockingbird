// Preloaded by `bun test` (bunfig.toml). A render trims the cache under
// MOCKINGBIRD_HOME, so a test run gets a throwaway one, never ~/.mockingbird
// (#586), and the workspace's projects folder goes inside it. An integration
// run's throwaway also links the real models and Chrome and copies the fonts,
// which the tests need and cost a download (#844). A caller's own MOCKINGBIRD_HOME wins in an
// integration run, as in CI.
import { afterAll } from "bun:test";
import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { removeHome, shareInto } from "./test-home-share.ts";

const integration = !!process.env.MOCKINGBIRD_INTEGRATION;
if (!integration || !process.env.MOCKINGBIRD_HOME) {
  const home = mkdtempSync(join(tmpdir(), "mb-test-home-"));
  if (integration) shareInto(join(homedir(), ".mockingbird"), home);
  process.env.MOCKINGBIRD_HOME = home;
  // The workspace's default projects folder is ~/Movies/mockingbird, outside the home above.
  process.env.MOCKINGBIRD_PROJECTS ??= join(home, "projects");
  afterAll(() => removeHome(home));
}
