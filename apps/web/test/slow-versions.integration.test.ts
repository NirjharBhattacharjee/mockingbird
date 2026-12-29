import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPage, launch, removeDir } from "./browser.ts";

/**
 * What the page says when git took too long to read a video's versions (#1092), with the video
 * already on screen, and that it asks again by itself, once. The refusal is put in the page's
 * way; the server's own is in apps/daemon/test/workspace-slow-git.test.ts.
 */

const root = mkdtempSync(join(tmpdir(), "web-slow-"));
afterAll(() => removeDir(root));

const SAID = "This video's versions took too long to read. Nothing is lost.";
const PANEL = `document.querySelector('#review-panel')`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("versions that couldn't be read", () => {
  test("the server's sentence shows beside the video, and the page asks once more", async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const server = await startServer({
      home: join(root, "home"),
      agents: [scripted()],
      page: buildPage(),
    });
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1440, height: 900 });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Slow film");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.body.innerText.includes("Nothing is on the timeline yet.")`);
      // Every ask for the video is refused from here on, and half a minute goes by in a second.
      await page.eval(`(() => {
        const { fetch, setTimeout } = window;
        Object.assign(window, { refuse: true, asked: 0, waits: 0, went: 0 });
        window.fetch = (url, o) => {
          if (!window.refuse || !/\\/video(\\?|$)/.test(String(url))) return fetch(url, o);
          window.asked++;
          return Promise.resolve(Response.json({ error: ${JSON.stringify(SAID)} }, { status: 503 }));
        };
        window.setTimeout = (f, ms, ...a) => {
          if (!(ms > 30_000 && ms < 40_000)) return setTimeout(f, ms, ...a);
          window.waits++;
          return setTimeout(() => { window.went = window.asked; f(); }, 1000);
        };
      })()`);
      await page.type("#message", "Hello");
      await page.click("Send");
      const alert = `${PANEL}.querySelector('[role="alert"]')`;
      await page.until(`${alert}?.innerText.includes(${JSON.stringify(SAID)})`);
      expect(await page.eval(`document.querySelector("#dock").innerText`)).toContain(
        "Nothing is on the timeline yet.",
      );
      await page.until("window.went > 0 && window.asked > window.went");
      // Not for ever: a git that hangs each time would hold the server each time.
      await Bun.sleep(1500);
      expect(await page.eval<number>("window.waits")).toBe(1);
      await page.eval("window.refuse = false");
      await page.click("Try again", "#review-panel button");
      await page.until(`!${alert}`);
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 60_000);
});
