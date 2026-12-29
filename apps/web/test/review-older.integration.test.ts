import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  allText,
  buildPage,
  GIT_WORDS,
  launch,
  removeDir,
  sideShows,
  startChanges,
  versionsIn,
} from "./browser.ts";

/**
 * Review past its first page of versions, and a thread whose files are gone
 * (#568), on the real server with the scripted agent.
 */

const root = mkdtempSync(join(tmpdir(), "web-older-"));
afterAll(() => removeDir(root));

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("older versions (integration)", () => {
  test("Show older lists the rest and says how many, and gone files are said as gone", async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const { edit } = await import("../../../packages/timeline/src/index.ts");
    const { saveVersion, versions } = await import("../../../packages/versions/src/index.ts");
    const server = await startServer({
      home: join(root, "home"),
      agents: [scripted()],
      page: buildPage(),
    });
    try {
      const chrome = await launch();
      try {
        const page = await chrome.open("about:blank");
        await page.view({ width: 1440, height: 900 });
        await page.goto(server.url);
        const body = () => page.eval<string>(allText("document.body"));
        await page.until(`document.documentElement.dataset.ready === "true"`);
        await page.click("New project");
        await page.type('[role="dialog"] input', "Older film");
        await page.click("Create", '[role="dialog"] button');
        await startChanges(page);

        // More versions than a page holds.
        const threads = join(root, "home", "threads");
        const [rel] = new Bun.Glob("**/videos/*/project.json").scanSync(threads);
        const file = join(threads, rel ?? "");
        const dir = dirname(dirname(dirname(file)));
        edit(file, [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
        for (let n = 1; n <= 31; n++) {
          // Each a title of its own, so History folds none of them (#666).
          edit(file, [{ op: "set", id: "t1", text: `Hi ${n}` }]);
          saveVersion(dir);
        }
        const all = versions(dir, 1000).length;
        const items = `${versionsIn("document.querySelector('#review-panel')")}`;
        await page.eval("window.old = true; location.reload()");
        await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
        await startChanges(page);
        await page.until(`!window.old && ${items} > 0`);
        await page.click("History", "#review-panel button");
        await page.until(`${allText("document.body")}.includes("The newest 30 of")`);
        expect(await body()).toContain(`The newest 30 of ${all} versions.`);
        expect(await page.eval<number>(items)).toBe(30);
        await sideShows(page, "Changes");
        const older = `[...document.querySelectorAll("#review-panel button")].find((b) => b.innerText === "Show older")`;
        await page.eval(`${older}.focus(), ${older}.click()`);
        await page.until(`${items} === ${all}`);
        expect(await body()).not.toContain("The newest");
        // Show older has gone, and the keyboard is on the first of the rows it brought.
        await page.until(`!${older}`);
        expect(
          await page.eval<number>(
            `[...document.querySelectorAll('#review-panel [aria-label="History"] > li')].findIndex((li) => li.contains(document.activeElement))`,
          ),
        ).toBe(30);

        // A page that only lengthens the one fold keeps paging until there are 10 rows (#686):
        // 70 saves of one title fill two pages, and the 20 titles before them make the rows.
        for (let n = 1; n <= 70; n++) {
          edit(file, [{ op: "set", id: "t1", text: `Same ${n}` }]);
          saveVersion(dir, "Same title");
        }
        await page.eval("window.old = true; location.reload()");
        await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
        await startChanges(page);
        await page.until(`!window.old && ${items} > 0`);
        await page.click("History", "#review-panel button");
        await page.until(`${items} >= 90`, 20_000);
        expect(await body()).toContain("The newest");

        // The thread's folder gone: neither new nor empty.
        rmSync(dir, { recursive: true, force: true });
        await page.eval("window.old = true; location.reload()");
        await page.until(
          `!window.old && ${allText("document.body")}.includes("This thread's files can't be found")`,
        );
        expect(await body()).not.toContain("No versions yet");
        expect(await body()).not.toContain("Nothing is on the timeline yet");
        expect(await body()).not.toMatch(GIT_WORDS);
      } finally {
        await chrome.close();
      }
    } finally {
      await server.stop();
    }
  }, 90_000);
});
