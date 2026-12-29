import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { allText, dockShows, type launch, type Page } from "./browser.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The Video tab (#667) in the pinned headless Chrome, on the in-page fake
 * server: the player takes the video's own shape (9:16, 1:1 and 16:9 show with
 * no black sides, over the open dock), the empty rows of a narrow window's are one
 * line, and the shortcuts are in a ? button. With MOCKINGBIRD_SHOTS set to a
 * folder, it saves each shape's page, and with MOCKINGBIRD_THEME the page's
 * theme.
 */

const SHAPES = ["16x9", "9x16", "1x1"] as const;
const SIZES = [
  [1440, 900],
  [1280, 720],
] as const;
/** Under 1024 px there's no dock, and the timeline is under the player. */
const NARROW = [900, 900] as const;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the Video tab (integration)", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  // The page before is closed, so a save it still has pending can't write over the next one's.
  let last: Page | undefined;
  /** The fake's thread `hash` with its video in `shape`. */
  const open = async (
    shape: string,
    hash = "t2",
    [width, height]: readonly number[] = SIZES[0],
  ) => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view({ width, height, dark: process.env.MOCKINGBIRD_THEME === "dark" });
    await page.goto(`http://127.0.0.1:${server.port}/?fake&shape=${shape}#${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    // Nothing kept from the test before: the pages share one browser's storage.
    // The dock is shut, as the most room there is for the player.
    await page.eval(
      `localStorage.clear(); localStorage.setItem("mockingbird:prefs", '{"layout":{"dock":false}}')`,
    );
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    if (width < 1024) await page.click("Tabs", "header button");
    return page;
  };
  /** The player's box, and the part of it the picture covers (object-fit: contain), in px. */
  const measure = (page: Page, root: string) =>
    page.eval<{ box: number[]; picture: number[] }>(`(() => {
      const v = document.querySelector("${root} video");
      const b = v.parentElement.getBoundingClientRect();
      const r = v.getBoundingClientRect();
      const k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
      return { box: [b.width, b.height], picture: [v.videoWidth * k, v.videoHeight * k] };
    })()`);

  /**
   * How far the Video tab scrolls, and whether the render buttons sit beside
   * the player (their left edge past its right one) rather than under it.
   */
  const fit = (page: Page, root: string) =>
    page.eval<{ scroll: number; beside: boolean }>(`(() => {
      const tab = document.querySelector('${root} section[aria-label="Video"]');
      const p = tab.querySelector("[data-player]").getBoundingClientRect();
      const buttons = [...tab.querySelectorAll("button")].filter((b) => /^Render/.test(b.textContent));
      return {
        scroll: tab.scrollHeight - tab.clientHeight,
        beside: buttons.length > 0 && buttons.every((b) => b.getBoundingClientRect().left >= p.right),
      };
    })()`);

  for (const [width, height] of SIZES) {
    for (const shape of SHAPES) {
      const at = `${width}x${height}`;
      test(`a ${shape} video fits the side panel at ${at}, with no black sides or scroll`, async () => {
        const root = "#review-panel";
        const page = await open(shape, "t2", [width, height]);
        await page.until(`document.querySelector("${root} video")?.readyState >= 1`);
        await page.until(
          `[...document.querySelectorAll("${root} img")].filter((i) => i.offsetParent).every((i) => i.complete)`,
        );
        const { box, picture } = await measure(page, root);
        const bars = 1 - (picture[0] * picture[1]) / (box[0] * box[1]);
        const { scroll, beside } = await fit(page, root);
        console.log(
          `${shape} ${at}: black bars ${(bars * 100).toFixed(1)}%, scrolls ${scroll} px, buttons ${beside ? "beside" : "under"}`,
        );
        await shot(page, `panel-${shape}-${at}`);
        expect(Math.abs(box[0] - picture[0])).toBeLessThanOrEqual(2);
        expect(Math.abs(box[1] - picture[1])).toBeLessThanOrEqual(2);
        expect(scroll).toBeLessThanOrEqual(0);
        // Beside a vertical one: under it they'd leave empty space.
        if (shape === "9x16") expect(beside).toBe(true);
        // With the dock open there's less room, and the whole picture still shows without a scroll.
        await dockShows(page, "Timeline");
        await page.until(`document.querySelector("#dock").offsetHeight >= 372`);
        const under = await page.eval<number>(`(() => {
          const tab = document.querySelector('${root} section[aria-label="Video"]').getBoundingClientRect();
          return document.querySelector("${root} [data-player]").getBoundingClientRect().bottom - tab.bottom;
        })()`);
        expect(under).toBeLessThanOrEqual(0);
      }, 30_000);
    }
  }

  test("a video with nothing but clips has one line where the empty rows were", async () => {
    // The fake's t5 is a rough cut: no text, overlay or sound.
    const page = await open("16x9", "t5", NARROW);
    const panel = `document.querySelector("#review-panel")`;
    await page.until(`${panel}?.querySelector('[data-row="Clips"] button')`);
    await page.click("All rows", "#review-panel button");
    await page.until(`${panel}.querySelector('[data-row="Captions"]')`);
    const text = await page.eval<string>(allText(panel));
    expect(text).toContain("Add text, an overlay or sound.");
    expect(text).not.toContain("None");
    for (const row of ["Text", "Overlays", "Sound"]) {
      expect(
        await page.eval<number>(`${panel}.querySelectorAll('[data-row="${row}"]').length`),
      ).toBe(0);
    }
    await shot(page, "empty-rows");
  }, 30_000);

  test("the shortcuts are in a ? button that opens a list and Esc closes", async () => {
    const page = await open("16x9", "t2", NARROW);
    const panel = `document.querySelector("#review-panel")`;
    const button = `${panel}.querySelector('button[aria-label="Keyboard shortcuts"]')`;
    await page.until(`${panel}?.querySelector('[data-row="Clips"] button')`);
    // Not a line under the timeline any more.
    expect(await page.eval<string>(allText(panel))).not.toContain("Space plays");
    expect(await page.eval<string>(`${button}?.getAttribute("aria-expanded")`)).toBe("false");
    // Reached by the keyboard: Tab from the rows' button lands on it (a button opens on Enter as any does).
    await page.eval(`${panel}.querySelector("[data-rows]").focus()`);
    await page.key("Tab");
    expect(await page.eval<boolean>(`document.activeElement === ${button}`)).toBe(true);
    await page.eval(`${button}.click()`);
    const list = `document.querySelector('section[aria-label="Keyboard shortcuts"]')`;
    await page.until(list);
    const said = await page.eval<string>(`${list}.innerText`);
    for (const key of ["Space", "S", "Ctrl or ⌘"]) expect(said).toContain(key);
    expect(await page.eval<string>(`${button}.getAttribute("aria-expanded")`)).toBe("true");
    await shot(page, "shortcuts");
    // Esc closes it and the keyboard goes back to the button.
    await page.key("Escape");
    await page.until(`!(${list})`);
    expect(await page.eval<boolean>(`document.activeElement === ${button}`)).toBe(true);
  }, 30_000);
});
