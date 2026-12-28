import { expect, test } from "bun:test";
import { join } from "node:path";

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a page's error fails its own test, unless the test expected it",
  async () => {
    // From the repo's root, where bunfig.toml has the preload.
    const run = Bun.spawn(
      [process.execPath, "test", join(import.meta.dir, "page-errors.probe.ts")],
      { cwd: join(import.meta.dir, "../../.."), stdout: "pipe", stderr: "pipe" },
    );
    const said = await new Response(run.stderr).text();
    expect(await run.exited).toBe(1);
    const failed = [...said.matchAll(/^\(fail\) (.+?)(?: \[.*)?$/gm)].map((m) => m[1]);
    expect(failed).toEqual([
      "fails: console.error",
      "fails: an uncaught exception, on a page the test closed",
      "fails: an answer of 500",
      "fails: an expected error that never comes",
      "fails: an error on a page an earlier test opened",
    ]);
    for (const why of [
      "the page logged: said out loud",
      "the page logged: Error: thrown late",
      "the page logged: 500 from http://127.0.0.1",
      "the page logged: said by the shared page",
      "the page never logged the error expected: /never said/",
    ])
      expect(said).toContain(why);
    expect(said).toContain("4 pass");
  },
  60_000,
);
