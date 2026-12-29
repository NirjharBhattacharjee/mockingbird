import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildPage,
  chromePath,
  launch,
  removeDir,
  sideShows,
  startChanges,
  versionsIn,
} from "./browser.ts";
import { shot } from "./serve.ts";

/**
 * Review's pictures of a change only to layout, a text moved (#608): a frame
 * of the composed video at each version, on the real server and engine.
 * With MOCKINGBIRD_SHOTS set, the card is saved there as a picture.
 */

const root = mkdtempSync(join(tmpdir(), "web-frame-"));
afterAll(() => removeDir(root));

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a layout change's pictures (integration)",
  () => {
    test("a text moved shows the video's frame before and after", async () => {
      process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
      // The engine the server starts draws the text with the same pinned Chrome.
      process.env.MOCKINGBIRD_CHROME = chromePath();
      const { startServer } = await import("../../daemon/src/workspace/server.ts");
      const { scripted } = await import("../../../packages/agents/src/index.ts");
      const { edit } = await import("../../../packages/timeline/src/index.ts");
      const { saveVersion } = await import("../../../packages/versions/src/index.ts");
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
          await page.until(`document.documentElement.dataset.ready === "true"`);
          await page.click("New project");
          await page.type('[role="dialog"] input', "Frame film");
          await page.click("Create", '[role="dialog"] button');
          await startChanges(page);

          const threads = join(root, "home", "threads");
          const [rel] = new Bun.Glob("**/videos/*/project.json").scanSync(threads);
          const file = join(threads, rel ?? "");
          const dir = dirname(dirname(dirname(file)));
          const made = Bun.spawnSync(
            [
              ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
              ...["-i", "testsrc=duration=2:size=640x360:rate=25", "-pix_fmt", "yuv420p"],
              join(dirname(file), "a.mp4"),
            ],
            { stdin: "ignore" },
          );
          expect(made.exitCode).toBe(0);
          edit(file, [
            { op: "add", type: "clip", path: "a.mp4", from: 0, to: 2 },
            { op: "add", type: "text", text: "Moved", from: 0, to: 2, y: 0.2 },
            { op: "set", look: { skipped: true, by: "user" } },
          ]);
          saveVersion(dir);
          edit(file, [{ op: "set", id: "t1", y: 0.8 }]);
          saveVersion(dir);

          await page.eval("window.old = true; location.reload()");
          await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
          await startChanges(page);
          await page.until(
            `!window.old && ${versionsIn("document.querySelector('#review-panel')")} > 2`,
          );
          // The pictures are on the Changes tab, and load once it shows.
          await sideShows(page, "Changes");
          // History's newest row, opened to its large pictures (#666).
          await page.click("History", "#review-panel button");
          const card = `document.querySelector('#review-panel [aria-label="History"] > li')`;
          await page.until(card);
          await page.until(`${card}.innerText.includes("moved down")`);
          await page.eval(`${card}.querySelector("button").click()`);
          const pictures = `[...${card}.querySelectorAll('img:not([alt=""])')]`;
          await page.until(
            `${pictures}.length === 2 && ${pictures}.every((i) => i.complete && i.naturalWidth > 0)`,
            60_000,
          );
          await shot(page, "review-frame");
          const alts = await page.eval<string[]>(`${pictures}.map((i) => i.alt)`);
          expect(alts).toEqual([
            'After: Text "Moved" at 0:00.0 moved down 60% of the picture',
            'Before: Text "Moved" at 0:00.0 moved down 60% of the picture',
          ]);
          expect(await page.eval<string>(`${card}.innerText`)).not.toContain("Footage changed");

          // The footage replaced after the version: the card says its pictures are of it now (#635).
          const later = new Date(Date.now() + 60_000);
          utimesSync(join(dirname(file), "a.mp4"), later, later);
          await page.eval("window.old = true; location.reload()");
          await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
          await startChanges(page);
          await page.until(
            `!window.old && ${versionsIn("document.querySelector('#review-panel')")} > 2`,
          );
          await sideShows(page, "Changes");
          await page.click("History", "#review-panel button");
          await page.until(card);
          await page.eval(`${card}.querySelector("button").click()`);
          await page.until(`${card}.innerText.includes("Footage changed since this version")`);
          await page.until(
            `${pictures}.length === 2 && ${pictures}.every((i) => i.complete && i.naturalWidth > 0)`,
            60_000,
          );
          await shot(page, "review-frame-footage");
        } finally {
          await chrome.close();
        }
      } finally {
        await server.stop();
      }
    }, 120_000);
  },
);
