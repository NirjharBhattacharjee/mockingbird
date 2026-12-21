// #841: `bun test` in a package's folder skips the root bunfig.toml preload, so
// there's no throwaway MOCKINGBIRD_HOME. mockingbirdHome() must refuse then,
// from every package folder (one that's added later is found here), and run
// with HOME in a temp folder so a failure can't touch the real one.
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const probe = join(import.meta.dir, "test-home.probe.ts");
const folders = ["apps", "packages"].flatMap((group) =>
  readdirSync(join(root, group))
    .map((name) => join(root, group, name))
    .filter((dir) => existsSync(join(dir, "package.json"))),
);

test("every package folder is found", () => {
  expect(folders.length).toBeGreaterThan(10);
});

test.each(folders.map((dir) => [dir.slice(root.length + 1), dir]))(
  "bun test in %s refuses the real home",
  (_name, dir) => {
    const home = mkdtempSync(join(tmpdir(), "mb-home-check-"));
    try {
      const { MOCKINGBIRD_HOME: _h, MOCKINGBIRD_INTEGRATION: _i, ...env } = process.env;
      const run = Bun.spawnSync([process.execPath, "test", probe], {
        cwd: dir,
        env: { ...env, HOME: home, USERPROFILE: home },
      });
      expect(run.stderr.toString()).toContain("1 pass");
      expect(run.exitCode).toBe(0);
      expect(existsSync(join(home, ".mockingbird"))).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
);
