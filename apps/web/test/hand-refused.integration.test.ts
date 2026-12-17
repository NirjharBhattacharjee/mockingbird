import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { allText, buildPage, launch } from "./browser.ts";
import { BAR, fill, hand, pick, q, rows, saved, versions } from "./hand-page.ts";

/**
 * What the page says when a change by hand isn't made, and what becomes of
 * the changes asked for around it, in the pinned headless Chrome on the
 * in-page fake server (`?fake`).
 */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a change by hand that's refused", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    const dist = buildPage();
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const path = join(dist, new URL(req.url).pathname);
        const file = statSync(path, { throwIfNoEntry: false })?.isFile();
        return new Response(Bun.file(file ? path : join(dist, "index.html")));
      },
    });
    chrome = await launch();
  });
  afterAll(async () => {
    try {
      await chrome?.close();
    } finally {
      server?.stop(true);
    }
  });

  /** The fake's second thread with its rows open, a clip selected, and each change taking `slow` ms to save. */
  const open = async (slow: number) => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.eval(`window.slowFake = ${slow}`);
    await rows(page);
    await pick(page, "Clips", "Why Lisbon");
    return page;
  };

  test("a refused change keeps its sentence, and the ones waiting behind it are still made (#429, #559)", async () => {
    const page = await open(300);
    const start = await versions(page);
    const value = (name: string) => page.eval<string>(`${hand(name)}.value`);

    // The clip is 30 to 61 of footage the fake makes 600 s long. An end past it, then two starts
    // typed while that saves: the server refuses the end. Neither start needed that end, so both
    // are made, and the sentence about the end is still there when they have been.
    await fill(page, "Ends at", "700");
    await Bun.sleep(30);
    await fill(page, "Starts at", "31");
    await fill(page, "Starts at", "32");
    await saved(page, start + 1);
    await Bun.sleep(400);
    expect(await page.eval<string>("document.body.innerText")).toContain(
      "That's past the end of the footage.",
    );
    expect(await versions(page)).toBe(start + 2);
    expect([await value("Starts at"), await value("Ends at")]).toEqual(["32", "61"]);

    // A sentence said while a change saves is still there once that change has saved.
    await fill(page, "Ends at", "45");
    await Bun.sleep(30);
    await fill(page, "Starts at", "abc");
    await saved(page, start + 2);
    await Bun.sleep(300);
    expect(
      await page.eval<string>(`${q('section[aria-label^="Clip:"] [role="alert"]')}?.innerText`),
    ).toBe("That isn't a number of seconds. Type one such as 4.5.");
    // The change after the refusal was a new one, so the sentence about the end has gone.
    expect(await page.eval<string>(allText("document.body"))).not.toContain("past the end");
  }, 30_000);

  test("the sentence about a number that can't be used stays when the video is only read again (#559)", async () => {
    const page = await open(0);
    const start = await versions(page);
    const why = () =>
      page.eval<string>(`${q('section[aria-label^="Clip:"] [role="alert"]')}?.innerText ?? ""`);
    const BEFORE = "That's before it starts. Make the end 30.2 or later.";

    // The clip is 30 to 61. An end before its start is refused on the page, with a sentence.
    await fill(page, "Ends at", "0");
    await page.until(q('section[aria-label^="Clip:"] [role="alert"]'));
    expect(await why()).toBe(BEFORE);
    // A preview is made, as after any change: the page reads the video again when it's asked
    // for, as it goes and when it's done. The clip is the same in each answer, and so is the sentence.
    await page.click("Render a preview", "#review-panel button");
    await page.until(BAR);
    await page.until(`!${BAR}`);
    await Bun.sleep(1300);
    expect(await why()).toBe(BEFORE);
    expect(await versions(page)).toBe(start);

    // A change to the clip itself is what the sentence waits for.
    await fill(page, "Starts at", "31");
    await saved(page, start);
    await page.until(`!${q('section[aria-label^="Clip:"] [role="alert"]')}`);
  }, 30_000);
});
