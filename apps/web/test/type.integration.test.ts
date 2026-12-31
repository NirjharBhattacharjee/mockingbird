import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dockShows, type launch } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The type, padding and scrollbars (#662), measured in the pinned Chrome on
 * the fake (`?fake`) with the dock open on Colour, in Latte and Mocha. With
 * MOCKINGBIRD_SHOTS set to a folder, it saves the screen at 1440, 1920 and
 * 390 px wide in both.
 */

type Measured = {
  label: { size: number; transform: string };
  upper: string[];
  xs: number;
  /** At the page's side, and at a tool panel's. */
  pad: number[];
  scrollbar: { width: string; colour: string };
  tabs: number[];
  controls: number[];
  cut: { names: number; clipped: string[] };
  row: { wraps: boolean; height: number };
};

const MEASURE = `(() => {
  const css = (el) => getComputedStyle(el);
  const px = (v) => Number.parseFloat(v);
  const label = document.querySelector('#dock-panel [class*="--text-label"]');
  // The grading page's scrolling body, and the dock's one row.
  const panel = document.querySelector("#dock-panel .overflow-y-auto");
  const tool = panel.querySelector("section");
  const row = document.querySelector("#dock-panel > header");
  const seen = (el) => el.offsetHeight > 0;
  const names = [...document.querySelectorAll('section[aria-label="Look"] [role="toolbar"] button > span:last-child')].filter(seen);
  const [tabs, controls] = [true, false].map((is) => [...row.querySelectorAll("button")].filter((el) => seen(el) && (el.role === "tab") === is));
  return {
    label: { size: px(css(label).fontSize), transform: css(label).textTransform },
    upper: [...document.querySelectorAll("body *")]
      .filter((el) => seen(el) && css(el).textTransform === "uppercase")
      .map((el) => el.textContent.trim()),
    xs: px(css(document.querySelector(".text-xs")).fontSize),
    pad: [panel, tool].map((el) => px(css(el).paddingLeft)),
    scrollbar: { width: css(panel).scrollbarWidth, colour: css(panel).scrollbarColor },
    tabs: tabs.map((el) => Math.round(el.getBoundingClientRect().height)),
    controls: controls.map((el) => Math.round(el.getBoundingClientRect().height)),
    cut: {
      names: names.length,
      clipped: names.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
    },
    row: { wraps: row.scrollWidth > row.clientWidth || row.scrollHeight > row.clientHeight, height: row.offsetHeight },
  };
})()`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("type and padding", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  const shots = process.env.MOCKINGBIRD_SHOTS;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
    if (shots) mkdirSync(shots, { recursive: true });
  });
  afterAll(async () => {
    await close?.();
  });

  /** The fake's second thread with the dock open on Colour; System follows `dark`. */
  const open = async (width: number, height: number, dark: boolean) => {
    const page = await chrome.open("about:blank");
    await page.view({ width, height, dark });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    // Below 1024 px there's no dock.
    if (width >= 1024) await dockShows(page, "Colour");
    return page;
  };

  for (const [theme, dark] of [
    ["latte", false],
    ["mocha", true],
  ] as const) {
    test(`in ${theme}, labels are 12 px in sentence case, tool panels 16 px in, the dock's row 38 px with 28 px controls, scrollbars thin`, async () => {
      const page = await open(1440, 900, dark);
      await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
      await page.until(`!document.querySelector("#dock [role=status]")`);
      expect(await page.eval<string>("document.documentElement.dataset.theme")).toBe(theme);
      const m = await page.eval<Measured>(MEASURE);
      console.log(`type ${theme}: ${JSON.stringify(m)}`);
      expect(m.label).toEqual({ size: 12, transform: "none" });
      expect(m.upper).toEqual([]);
      expect(m.xs).toBe(13);
      // The panels meet the dock's edge, and hold their own padding.
      expect(m.pad).toEqual([0, 16]);
      expect(m.scrollbar.width).toBe("thin");
      expect(m.scrollbar.colour).not.toBe("auto");
      expect(m.controls.length).toBeGreaterThan(3);
      for (const h of m.controls) expect(h).toBe(28);
      // The tabs fill the row.
      expect(m.tabs.length).toBe(6);
      for (const h of m.tabs) expect(h).toBe(38);
      expect(m.row).toEqual({ wraps: false, height: 38 });
      // Every look's name shows in full, and None's.
      expect(m.cut.names).toBe(6);
      expect(m.cut.clipped).toEqual([]);
    }, 30_000);
  }

  test.skipIf(!shots)(
    "the screen at 1440, 1920 and 390 px wide",
    async () => {
      for (const [width, height] of [
        [1440, 900],
        [1920, 1080],
        [390, 844],
      ] as const) {
        for (const [theme, dark] of [
          ["latte", false],
          ["mocha", true],
        ] as const) {
          const page = await open(width, height, dark);
          // A phone's dock may not show Colour's controls; the shot is taken either way.
          await page
            .until(`document.querySelector("#dock-panel [aria-label='Clips']")`, 5_000)
            .catch(() => {});
          await Bun.sleep(1000);
          await page.shot(join(shots as string, `${theme}-${width}.png`));
        }
      }
    },
    120_000,
  );
});
