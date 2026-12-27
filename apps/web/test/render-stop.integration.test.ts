import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { allText, GIT_WORDS, type launch } from "./browser.ts";
import { BAR, fill, PANEL, panelText, pick, rows, saved, shot, versions } from "./hand-page.ts";
import { servePage } from "./serve.ts";

/**
 * A change made by hand while the full video is made (#567): the render goes
 * on, the page says the change will show after it, and Stop ends it. On the
 * in-page fake server (`?fake`).
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("stopping the full video", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  test("a change during the full video waits for it, and Stop ends it", async () => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t4`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.until(`${PANEL}?.innerText.includes("Render the full video")`);
    await page.eval("window.holdFake = true");
    await page.click("Render the full video", "#review-panel button");
    await page.until(`${allText(PANEL)}.includes("Making the full video, 80%")`);

    await rows(page);
    const start = await versions(page);
    await pick(page, "Text", "Episode 12");
    await fill(page, "Size", "2");
    await saved(page, start);
    await page.until(
      `${allText(PANEL)}.includes("Your change will show when the render finishes.")`,
    );
    expect(await panelText(page)).toContain("Making the full video, 80%");
    await shot(page, "render-queued");

    const stop = `${PANEL}.querySelector('button[aria-label="Stop making the full video"]')`;
    await page.eval(`${stop}.click()`);
    // The preview of the change takes its place.
    await page.until(`${allText(PANEL)}.includes("Making a preview")`);
    expect(await page.eval<boolean>(`!${stop}`)).toBe(true);
    await page.eval("delete window.holdFake");
    await page.until(`!${BAR}`);
    expect(await panelText(page)).not.toContain("Final");
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);
  }, 30_000);
});
