import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allText,
  buildPage,
  dockShows,
  GIT_WORDS,
  launch,
  move,
  removeDir,
  sideShows,
  versionsIn,
} from "./browser.ts";

/**
 * A video whose project file is damaged, and a project whose folder was
 * moved (#415), on the real server with the scripted agent: the page says
 * what's wrong and how to get back, and nothing moves on its own.
 */

const root = mkdtempSync(join(tmpdir(), "web-gone-"));
afterAll(() => removeDir(root));

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "folders and files gone (integration)",
  () => {
    test("a damaged video says so and goes back, and a moved project is found again", async () => {
      process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
      const { startServer } = await import("../../daemon/src/workspace/server.ts");
      const { scripted } = await import("../../../packages/agents/src/index.ts");
      const server = await startServer({
        home: join(root, "home"),
        agents: [scripted()],
        page: buildPage(),
      });
      try {
        const chrome = await launch();
        try {
          const page = await chrome.open("about:blank");
          page.expectError(/^400 from .*\/api\/projects$/); // the folder that isn't the project
          // Wide enough for the video beside the conversation.
          await page.view({ width: 1440, height: 900 });
          await page.goto(server.url);
          const body = () => page.eval<string>(allText("document.body"));
          await page.until(`document.documentElement.dataset.ready === "true"`);
          await page.click("New project");
          await page.type('[role="dialog"] input', "Gone film");
          await page.click("Create", '[role="dialog"] button');
          await page.until(
            `${allText("document.body")}.includes("No versions yet") || ${versionsIn("document.querySelector('#review-panel')")}`,
          );

          // A damaged project file: the timeline says so, and the newest version can be gone back to.
          const [file] = new Bun.Glob("**/videos/*/project.json").scanSync(
            join(root, "home", "threads"),
          );
          writeFileSync(join(root, "home", "threads", file ?? ""), "{ not json");
          await page.eval("window.old = true; location.reload()");
          await page.until(
            `!window.old && ${allText("document.body")}.includes("This video's file is damaged")`,
          );
          // Each said where a person sees it: the timeline on the Video tab, the versions on Review.
          const seen = () => page.eval<string>("document.body.innerText");
          expect(await seen()).toContain("This video's file is damaged");
          expect(await body()).not.toContain("Nothing is on the timeline yet.");
          /** How many times the page shows `words`: once wherever the person is, on any page of the dock or with it shut. */
          const times = async (words: string) => (await seen()).split(words).length - 1;
          const everywhere = async (words: string) => {
            const found: Record<string, number> = {};
            for (const tab of ["Timeline", "Basic"]) {
              await dockShows(page, tab);
              found[tab] = await times(words);
            }
            await page.click("", '#dock button[aria-label="Close the dock"]');
            await page.until(`document.querySelector('#dock[data-open="false"]')`);
            found["the dock shut"] = await times(words);
            await dockShows(page, "Timeline");
            return found;
          };
          const once = { Timeline: 1, Basic: 1, "the dock shut": 1 };
          expect(await everywhere("This video's file is damaged")).toEqual(once);
          await sideShows(page, "Review");
          expect(await seen()).toContain("aren't a version yet");
          await page.click("Go back to this", "#review-panel button");
          await page.click("Go back", '[role="dialog"] button:not([aria-label])');
          await page.until(`!${allText("document.body")}.includes("This video's file is damaged")`);
          await sideShows(page, "Video");
          await page.until(`document.body.innerText.includes("Nothing is on the timeline yet.")`);

          // A moved project folder: marked, and pointing at where it went brings it back.
          const was = join(root, "projects", "Gone film");
          const moved = join(root, "projects", "Gone film, moved");
          await move(was, moved);
          await page.eval("window.old = true; location.reload()");
          await page.until(
            `!window.old && document.body.innerText.includes("This project's folder can't be found")`,
          );
          await page.click("Find its folder", "nav button");
          await page.until(`document.querySelector('[role="dialog"] input')`);
          // A folder that isn't the project is refused in the dialog, and left as it was.
          const wrong = join(root, "clips");
          mkdirSync(wrong);
          await page.type('[role="dialog"] input', wrong);
          await page.click("Open", '[role="dialog"] button');
          await page.until(
            `${allText("document.body")}.includes("That isn't this project's folder")`,
          );
          expect(readdirSync(wrong)).toEqual([]);
          await page.click("Cancel", '[role="dialog"] button');
          await page.until(`!document.querySelector('[role="dialog"]')`);
          await page.click("Find its folder", "nav button");
          await page.until(`document.querySelector('[role="dialog"] input')`);
          await page.type('[role="dialog"] input', moved);
          await page.click("Open", '[role="dialog"] button');
          await page.until(
            `!${allText("document.body")}.includes("This project's folder can't be found")`,
          );
          // Brought back, not opened a second time.
          expect(
            await page.eval<number>(
              `(async () => (await (await fetch("/api/state")).json()).projects.length)()`,
            ),
          ).toBe(1);
          expect(await body()).not.toMatch(GIT_WORDS);

          // The thread's own folder gone: said as plainly, wherever the person is.
          const [own = ""] = readdirSync(join(root, "home", "threads"));
          await move(join(root, "home", "threads", own), join(root, "gone"));
          await page.eval("window.old = true; location.reload()");
          const files = "This thread's files can't be found.";
          await page.until(`!window.old && document.body.innerText.includes("${files}")`);
          await sideShows(page, "Video");
          expect(await everywhere(files)).toEqual(once);
        } finally {
          await chrome.close();
        }
      } finally {
        await server.stop();
      }
    }, 60_000);
  },
);
