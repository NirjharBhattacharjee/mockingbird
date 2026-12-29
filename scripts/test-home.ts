// Preloaded by `bun test` (bunfig.toml). A render trims the cache under
// MOCKINGBIRD_HOME, so a test run gets a throwaway one, never ~/.mockingbird
// (#586), and the workspace's projects folder goes inside it. An integration
// run's throwaway also links the real models and Chrome and copies the fonts,
// which the tests need and cost a download (#844). A caller's own MOCKINGBIRD_HOME wins in an
// integration run, as in CI.
//
// The run also gets one temp folder of its own, removed at the end, so it
// leaves nothing in the computer's (#1359).
import { afterAll } from "bun:test";
import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { removeHome, shareInto } from "./test-home-share.ts";

// Short, since a Unix socket's path under it can only be about 100 characters.
const temp = mkdtempSync(join(tmpdir(), "mbt-"));
for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = temp;

// The home below is in it, and links the real models: `removeHome` unlinks before it deletes.
afterAll(() => removeHome(temp));

const integration = !!process.env.MOCKINGBIRD_INTEGRATION;
if (!integration || !process.env.MOCKINGBIRD_HOME) {
  const home = mkdtempSync(join(tmpdir(), "mb-test-home-"));
  if (integration) shareInto(join(homedir(), ".mockingbird"), home);
  process.env.MOCKINGBIRD_HOME = home;
  // The workspace's default projects folder is ~/Movies/mockingbird, outside the home above.
  process.env.MOCKINGBIRD_PROJECTS ??= join(home, "projects");
}

// `Bun.spawn` without `env` passes on what this process started with, not `process.env`, so a
// child would miss the folder and the home above. It gets the two added to that, and no later
// change: tests empty `process.env.PATH` and still expect their programs to start.
const started = { ...process.env };
for (const name of ["spawn", "spawnSync"] as const) {
  const real = Bun[name] as (...args: unknown[]) => unknown;
  Object.assign(Bun, {
    [name]: (first: string[] | { env?: object }, options?: { env?: object }) =>
      Array.isArray(first)
        ? real(first, { ...options, env: options?.env ?? started })
        : real({ ...first, env: first.env ?? started }),
  });
}
