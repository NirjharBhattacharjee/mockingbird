import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page, saveGrade, sideShows } from "./browser.ts";
import { pick, press, saved, versions } from "./hand-page.ts";
import { servePage } from "./serve.ts";

/**
 * What the dock remembers and when it lets go, in the pinned headless Chrome
 * on the in-page fake server: a zoom is one thread's and one video's, a play
 * that never started isn't kept for later, the question about keeping an
 * edit stays open while it's read, and what's selected is marked in the
 * picture whatever the window's width was when it was.
 */

const ZOOM = `document.querySelector("#dock-panel [data-zoom]")`;
const HEADER = `document.querySelector("#dock-panel > header")`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("what the dock remembers", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async (hash = "#t2", size = { width: 1440, height: 900 }) => {
    const page = await chrome.open("about:blank");
    await page.view(size);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  /** Zooms the clips in about their middle, and scrolls them along. */
  const zoomIn = async (page: Page) => {
    await page.until(ZOOM);
    await page.eval(`(() => {
      const row = ${ZOOM}.querySelector('[data-row="Clips"]');
      const r = row.getBoundingClientRect();
      row.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -150, clientX: r.left + r.width / 2, clientY: r.top + 5 }));
    })()`);
    await page.until(`Number(${ZOOM}.dataset.zoom) > 3 && ${ZOOM}.scrollLeft > 100`);
  };
  const zoomed = (page: Page) =>
    page.eval<[string, number]>(`[${ZOOM}.dataset.zoom, ${ZOOM}.scrollLeft]`);

  test("a zoom isn't another thread's, or another video's", async () => {
    // Both threads have a video named Interview, as long as each other's.
    const page = await open("#t2");
    await zoomIn(page);
    await page.eval(`window.was = ${ZOOM}; location.hash = "t1"`);
    await page.until(`!window.was.isConnected && ${ZOOM}`);
    expect(await zoomed(page)).toEqual(["1.00", 0]);
    await page.close();

    // Two videos of one thread, as one is picked in the dock.
    const two = await open("#t5");
    await zoomIn(two);
    const name = () =>
      two.eval<string>(`${HEADER}.querySelector('[aria-label="Which video"]').title`);
    const other = (await name()) === "Episode 12" ? "Episode 12 short" : "Episode 12";
    await two.eval(`${HEADER}.querySelector('[aria-label="Which video"]').click()`);
    const option = `[...document.querySelectorAll('[role="option"]')].find((o) => o.innerText === "${other}")`;
    await two.until(option);
    await two.eval(`${option}.click()`);
    await two.until(`${HEADER}.querySelector('[aria-label="Which video"]').title === "${other}"`);
    expect(await zoomed(two)).toEqual(["1.00", 0]);
    await two.close();
  }, 30_000);

  test("a play the player never got to isn't kept for the next time the Video tab opens", async () => {
    const page = await open();
    await page.until(`document.querySelector("#review-panel video")?.readyState >= 1`);
    await page.eval(
      `window.plays = 0; HTMLMediaElement.prototype.play = () => { window.plays++; return Promise.resolve(); }; 0`,
    );
    const shut = `document.querySelector('#side-tabs [aria-label="Close Video"]').click()`;
    await page.eval(shut);
    await page.until(`!document.querySelector("video")`);
    // Play opens the tab, which is closed again before the video can load.
    await page.eval(`(async () => {
      document.querySelector('#dock button[aria-label="Play"]').click();
      while (!document.querySelector("video")) await Promise.resolve();
      ${shut};
    })()`);
    await page.until(`!document.querySelector("video")`);
    expect(await page.eval<number>("window.plays")).toBe(0);
    await sideShows(page, "Video");
    await page.until(`document.querySelector("#review-panel video")?.readyState >= 1`);
    await Bun.sleep(200);
    expect(await page.eval<number>("window.plays")).toBe(0);
    await page.close();
  }, 30_000);

  test("with every clip taken out there's nothing to play, though its captions still have a row", async () => {
    const page = await open();
    const play = `document.querySelector('#dock button[aria-label="Play"]')`;
    await page.until(`${play} && !${play}.disabled`);
    for (const name of ["Opening line", "Why Lisbon", "The laugh", "Moving here", "Last word"]) {
      const before = await versions(page);
      await pick(page, "Clips", name);
      await press(page, "Delete");
      await saved(page, before);
    }
    await page.until(`document.querySelector('#dock [data-row="Captions"] [data-bar]')`);
    expect(await page.eval<boolean>(`${play}.disabled`)).toBe(true);
    await page.close();
  }, 30_000);

  test("on the timeline a saved grade's question stays open, and a cut there shows no Save grade", async () => {
    const page = await open();
    await dockShows(page, "Basic");
    const exposure = `document.querySelector('#dock [role="slider"][aria-label="Exposure"]')`;
    await page.until(exposure);
    for (const type of ["keydown", "keyup"]) {
      await page.eval(
        `${exposure}.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, key: "ArrowRight", shiftKey: true }))`,
      );
    }
    await page.until(`document.querySelector("#dock-actions").textContent.includes("Unsaved")`);
    await saveGrade(page);
    await page.until(`document.querySelector("#dock-actions").textContent.includes("Saved")`);
    // The minute it says so for goes by as soon as the page's clock is moved on.
    await page.eval(`(() => {
      window.ahead = 0;
      const now = Date.now, every = window.setInterval;
      Date.now = () => now() + window.ahead;
      window.setInterval = (fn, ms, ...rest) => every(fn, ms === 60_000 ? 50 : ms, ...rest);
    })()`);
    await dockShows(page, "Timeline");
    const keep = `[...${HEADER}.querySelectorAll("button")].find((b) => b.textContent === "Keep it in the video")`;
    await page.until(keep);

    // A clip cut in two is the timeline's own change: no button to save a grade comes and goes for it.
    await page.eval(`(() => {
      window.seen = [];
      const look = () => {
        for (const b of ${HEADER}.querySelectorAll("button")) window.seen.push(b.textContent);
        window.seen.push(${HEADER}.querySelector("[role=status]")?.textContent);
      };
      new MutationObserver(look).observe(${HEADER}, { subtree: true, childList: true, attributes: true, characterData: true });
    })()`);
    const bars = `document.querySelectorAll('#dock-panel [data-row="Clips"] [data-bar]').length`;
    const before = await page.eval<number>(bars);
    for (let i = 0; i < 20; i++)
      await page.eval(
        `document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }))`,
      );
    await page.eval(
      `document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "s" }))`,
    );
    await page.until(`${bars} === ${before + 1} && ${keep} && !${keep}.disabled`);
    const seen = await page.eval<string[]>("window.seen");
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((t) => t === "Save grade" || t?.startsWith("Saving"))).toEqual([]);

    await page.eval(`${keep}.click()`);
    const asks = `document.querySelector('[role="dialog"]')?.textContent.includes("Keep this version?")`;
    await page.until(asks);
    await page.eval("window.ahead = 120_000");
    await Bun.sleep(400);
    expect(await page.eval<boolean>(asks)).toBe(true);
    // Closed, there's nothing left to say about the grade.
    await page.click("Cancel", '[role="dialog"] button');
    await page.until(`!document.querySelector('[role="dialog"]') && !${keep}`);
    expect(await page.eval<boolean>(`!!${HEADER}.querySelector("[role=status]")`)).toBe(false);
    await page.close();
  }, 30_000);

  test("what was selected with the rows shut is marked in the picture once the dock is there", async () => {
    const page = await open("#t2", { width: 1000, height: 900 });
    await page.click("Tabs", "fieldset button");
    await sideShows(page, "Video");
    await page.click("All rows", "#review-panel button");
    const text = `document.querySelector('#review-panel [data-row="Text"] [data-bar]')`;
    await page.until(text);
    await page.eval(`${text}.click()`);
    await page.until(`${text}.getAttribute("aria-pressed") === "true"`);
    await page.click("Fewer rows", "#review-panel button");
    await page.until(`!${text}`);
    await page.view({ width: 1440, height: 900 });
    await dockShows(page, "Timeline");
    await page.until(
      `document.querySelector('#dock-panel [data-row="Text"] [aria-pressed="true"]')`,
    );
    await page.until(`document.querySelector('[data-picture] [data-mark][aria-pressed="true"]')`);
    await page.close();
  }, 30_000);
});
