import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch } from "./browser.ts";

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
  pad: number;
  scrollbar: { width: string; colour: string };
  controls: number[];
  cut: { names: number; clipped: string[] };
  row: { wraps: boolean; height: number };
};

const MEASURE = `(() => {
  const css = (el) => getComputedStyle(el);
  const px = (v) => Number.parseFloat(v);
  const label = document.querySelector('#dock-panel [class*="--text-label"]');
  const panel = document.querySelector("#dock-panel");
  const row = document.querySelector('#dock [role="tablist"][aria-label="Dock"]').parentElement;
  const seen = (el) => el.offsetHeight > 0;
  const names = [...document.querySelectorAll('section[aria-label="Look"] [role="toolbar"] button > span:last-child')].filter(seen);
  // The dock's switch, its other buttons and the Colour tab's toolbar.
  const controls = [
    row.querySelector('[role="tablist"]'),
    ...row.querySelectorAll(":scope > button, #dock-actions button"),
    ...panel.querySelector('[role="tablist"]').parentElement.querySelectorAll(":scope > button, :scope > span > button"),
  ].filter(seen);
  return {
    label: { size: px(css(label).fontSize), transform: css(label).textTransform },
    upper: [...document.querySelectorAll("body *")]
      .filter((el) => seen(el) && css(el).textTransform === "uppercase")
      .map((el) => el.textContent.trim()),
    xs: px(css(document.querySelector(".text-xs")).fontSize),
    pad: px(css(panel).paddingTop),
    scrollbar: { width: css(panel).scrollbarWidth, colour: css(panel).scrollbarColor },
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
  let server: ReturnType<typeof Bun.serve>;
  const shots = process.env.MOCKINGBIRD_SHOTS;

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
    if (shots) mkdirSync(shots, { recursive: true });
  });
  afterAll(async () => {
    try {
      await chrome?.close();
    } finally {
      server?.stop(true);
    }
  });

  /** The fake's second thread with the dock open on Colour; System follows `dark`. */
  const open = async (width: number, height: number, dark: boolean) => {
    const page = await chrome.open("about:blank");
    await page.view({ width, height, dark });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.eval(
      `document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, altKey: true, key: "3", code: "Digit3" }))`,
    );
    return page;
  };

  for (const [theme, dark] of [
    ["latte", false],
    ["mocha", true],
  ] as const) {
    test(`in ${theme}, labels are 12 px in sentence case, panels 16 px in, dock controls 32 to 34 px, scrollbars thin`, async () => {
      const page = await open(1440, 900, dark);
      await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
      await page.until(`!document.querySelector("#dock [role=status]")`);
      expect(await page.eval<string>("document.documentElement.dataset.theme")).toBe(theme);
      const m = await page.eval<Measured>(MEASURE);
      console.log(`type ${theme}: ${JSON.stringify(m)}`);
      expect(m.label).toEqual({ size: 12, transform: "none" });
      expect(m.upper).toEqual([]);
      expect(m.xs).toBe(13);
      expect(m.pad).toBe(16);
      expect(m.scrollbar.width).toBe("thin");
      expect(m.scrollbar.colour).not.toBe("auto");
      expect(m.controls.length).toBeGreaterThan(4);
      for (const h of m.controls) expect(h).toBeWithin(32, 35);
      expect(m.row.wraps).toBe(false);
      // Every look's name shows in full.
      expect(m.cut.names).toBe(5);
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
