import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { allText, GIT_WORDS, type launch } from "./browser.ts";
import { BAR, fill, PANEL, panelText, pick, rows, saved, shot, versions } from "./hand-page.ts";
import { servePage } from "./serve.ts";

/**
 * A change made by hand while the full video is made (#567): the render goes
 * on, the page says the change will show after it, and Stop ends it. And a
 * video that waits for another one on the computer (#1360), which can be
 * stopped too. On the in-page fake server (`?fake`).
 */
const ROW = `document.querySelector("[data-render-row]")`;
const stopping = (what: string) => `${PANEL}.querySelector('[aria-label="Stop making ${what}"]')`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("stopping a video on its way", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async (at: string) => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake${at}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.until(`${PANEL}?.innerText.includes("Render the full video")`);
    return page;
  };

  test("a change during the full video waits for it, and Stop ends it", async () => {
    const page = await open("#t4");
    await page.eval("window.holdFake = true");
    await page.click("Render the full video", "#review-panel button");
    await page.until(`${allText(PANEL)}.includes("Making the full video, 80%")`);

    await rows(page);
    const start = await versions(page);
    await pick(page, "Text", "Episode 12");
    await fill(page, "Size", "2");
    await saved(page, start);
    await page.until(`${allText(PANEL)}.includes("Your change shows next.")`);
    expect(await panelText(page)).toContain("Full video, 80%");
    await shot(page, "render-queued");

    const stop = stopping("the full video");
    await page.eval(`${stop}.click()`);
    // The preview of the change takes its place.
    await page.until(`${allText(PANEL)}.includes("Making a preview")`);
    expect(await page.eval<boolean>(`!${stop}`)).toBe(true);
    await page.eval("delete window.holdFake");
    await page.until(`!${BAR}`);
    expect(await panelText(page)).not.toContain("Final");
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);
  }, 30_000);

  test("a preview that waits for another video says so, and can be stopped until its turn", async () => {
    const page = await open("#t2");
    const waits = `${ROW}.innerText.includes("Waiting for another video to finish")`;
    const stop = stopping("the preview");
    const kept = `${ROW}.contains(document.activeElement)`;
    const newest = () => page.eval<string>(`${ROW}.innerText`);
    await page.until(`${ROW}.querySelector("[data-make]")`);
    const before = await newest();

    // It says so as soon as the server does, before the video has been fetched again.
    await page.eval("window.busyFake = window.holdFake = window.holdVideo = true");
    await page.click("Render a preview", "#review-panel button");
    await page.until(waits);
    await page.eval("delete window.holdVideo");
    // Nothing is made yet, so there's no percent, and the bar empties.
    expect(await newest()).not.toContain("%");
    expect(await page.eval<boolean>(`${BAR}.hasAttribute("aria-valuenow")`)).toBe(false);
    await page.until(`${BAR}.firstElementChild.offsetWidth === 0`);
    await shot(page, "render-waits");
    await page.eval(`${stop}.focus(); ${stop}.click()`);
    await page.until(`!${BAR}`);
    expect(await newest()).toBe(before);
    expect(await page.eval<boolean>(`document.activeElement.matches("[data-make]")`)).toBe(true);

    // Its turn comes with the keyboard on Stop, which goes: a preview is over in moments.
    await page.click("Render a preview", "#review-panel button");
    await page.until(waits);
    await page.eval(`${stop}.focus(); delete window.busyFake`);
    await page.until(`${ROW}.innerText.includes("Making a preview, 80%")`);
    expect(await page.eval<boolean>(`!${stop} && ${kept}`)).toBe(true);
    await page.eval("delete window.holdFake");
    await page.until(`!${BAR}`);
    await page.until(`${ROW}.innerText.includes("just now")`);
  }, 30_000);

  test("a change made while the full video waits shows after it, or at once when that's stopped", async () => {
    const page = await open("#t4");
    await page.eval("window.busyFake = true");
    await page.click("Render the full video", "#review-panel button");
    await page.until(`${allText(PANEL)}.includes("Waiting for another video to finish")`);
    await rows(page);
    const start = await versions(page);
    await pick(page, "Text", "Episode 12");
    await fill(page, "Size", "2");
    await saved(page, start);
    const both = "Full video, waiting its turn. Your change shows next.";
    await page.until(`${allText(PANEL)}.includes(${JSON.stringify(both)})`);

    // The change's preview takes the full video's place in the line.
    await page.eval(`${stopping("the full video")}.click()`);
    await page.until(stopping("the preview"));
    expect(await panelText(page)).toContain("Waiting for another video to finish");
    // Nothing is rendered yet, and the keyboard keeps its place there too.
    const makes = `document.activeElement.matches("[data-make]")`;
    await page.eval(`${stopping("the preview")}.focus(); ${stopping("the preview")}.click()`);
    await page.until(`!${BAR} && ${makes}`);
    await page.click("Render a preview", "#review-panel button");
    await page.until(stopping("the preview"));
    await page.eval(`window.holdFake = true; ${stopping("the preview")}.focus()`);
    await page.eval("delete window.busyFake");
    await page.until(`${allText(PANEL)}.includes("Making a preview, 80%")`);
    expect(await page.eval<boolean>(`document.activeElement.contains(${BAR})`)).toBe(true);
    await page.eval("delete window.holdFake");
    await page.until(`!${BAR} && ${makes}`);
    expect(await panelText(page)).not.toContain("Final");
  }, 30_000);
});
