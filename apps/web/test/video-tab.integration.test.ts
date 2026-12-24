import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { allText, buildPage, launch, type Page } from "./browser.ts";

/**
 * The Video tab (#667) in the pinned headless Chrome, on the in-page fake
 * server: the player takes the video's own shape (9:16, 1:1 and 16:9 show with
 * no black sides, in the dock and in the side panel), the empty rows are one
 * line, and the shortcuts are in a ? button. With MOCKINGBIRD_SHOTS set to a
 * folder, it saves each shape's page, and with MOCKINGBIRD_THEME the page's
 * theme.
 */

const SHAPES = ["16x9", "9x16", "1x1"] as const;
const PLACES = { panel: "#review-panel", dock: "#dock-panel" } as const;
const SIZES = [
  [1440, 900],
  [1280, 720],
] as const;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the Video tab (integration)", () => {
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

  // The page before is closed, so a save it still has pending can't write over the next one's.
  let last: Page | undefined;
  /** The fake's thread `hash` with its video in `shape`, in the side panel or the dock. */
  const open = async (
    shape: string,
    place: keyof typeof PLACES,
    hash = "t2",
    [width, height]: readonly number[] = SIZES[0],
  ) => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view({ width, height, dark: process.env.MOCKINGBIRD_THEME === "dark" });
    await page.goto(`http://127.0.0.1:${server.port}/?fake&shape=${shape}#${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    // The pages share a profile, so each says where its tab is.
    const saved = JSON.stringify({
      layout: place === "dock" ? { dock: true, tab: "timeline" } : {},
    });
    await page.eval(`localStorage.setItem("mockingbird:prefs", ${JSON.stringify(saved)})`);
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    return page;
  };
  const shot = async (page: Page, name: string) => {
    const dir = process.env.MOCKINGBIRD_SHOTS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.shot(join(dir, `${name}.png`));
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
    for (const place of Object.keys(PLACES) as (keyof typeof PLACES)[]) {
      for (const shape of SHAPES) {
        const at = `${width}x${height}`;
        test(`a ${shape} video fits the ${place} at ${at}, with no black sides or scroll`, async () => {
          const root = PLACES[place];
          const page = await open(shape, place, "t2", [width, height]);
          await page.until(`document.querySelector("${root} video")?.readyState >= 1`);
          await page.until(
            `[...document.querySelectorAll("${root} img")].filter((i) => i.offsetParent).every((i) => i.complete)`,
          );
          const { box, picture } = await measure(page, root);
          const bars = 1 - (picture[0] * picture[1]) / (box[0] * box[1]);
          const { scroll, beside } = await fit(page, root);
          console.log(
            `${place} ${shape} ${at}: black bars ${(bars * 100).toFixed(1)}%, scrolls ${scroll} px, buttons ${beside ? "beside" : "under"}`,
          );
          await shot(page, `${place}-${shape}-${at}`);
          expect(Math.abs(box[0] - picture[0])).toBeLessThanOrEqual(2);
          expect(Math.abs(box[1] - picture[1])).toBeLessThanOrEqual(2);
          expect(scroll).toBeLessThanOrEqual(0);
          // The dock is short, so the buttons go beside the player where they're in view, and
          // beside a vertical one anywhere: under it they'd leave empty space and push the timeline down.
          if (place === "dock" || shape === "9x16") expect(beside).toBe(true);
        }, 30_000);
      }
    }
  }

  test("a video with nothing but clips has one line where the empty rows were", async () => {
    // The fake's t5 is a rough cut: no text, overlay or sound.
    const page = await open("16x9", "panel", "t5");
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
    const page = await open("16x9", "panel");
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
