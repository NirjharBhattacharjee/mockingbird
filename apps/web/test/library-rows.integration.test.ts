import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type launch, showOnly } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The library's rows and preview at a phone's width, on the in-page fake server in the
 * pinned headless Chrome (#559).
 */

const LIB = `[...document.querySelectorAll('[role="dialog"]')].find((d) => d.querySelector("[data-group]"))`;
const LONG = `Recording 2024-11-03 at 14.22.07 - interview final take 2 with the long name that goes on and on.wav`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the library's rows (integration)", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  test("a music row with a long name stays inside a phone's screen, its menu in reach", async () => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 390, height: 800 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.eval(`document.querySelector('button[aria-label="Show projects"]').click()`);
    await showOnly(page, "Lisbon interview");
    await page.click("", 'nav button[aria-label="Library of Lisbon interview"]');
    await page.until(`${LIB}?.querySelector("[data-group]")`);
    await page.eval(`(() => {
      const files = new DataTransfer();
      files.items.add(new File(["x"], ${JSON.stringify(LONG)}));
      const input = ${LIB}.querySelector('input[type="file"]');
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await page.until(`${LIB}.innerText.includes("Recording 2024")`);
    const at = `[...${LIB}.querySelectorAll('[data-group="Music"] [data-file]')].find((l) => l.innerText.includes("Recording 2024"))`;
    await page.eval(`${at}.click()`);
    await page.until(`${LIB}.querySelector('button[aria-label^="More for Recording"]')`);
    const row = await page.eval<{
      right: number;
      menu: number;
      scroll: number;
      client: number;
    }>(`(() => {
      const li = ${at};
      const menu = ${LIB}.querySelector('button[aria-label^="More for"]').getBoundingClientRect();
      const box = ${LIB}.querySelector(".overflow-y-auto");
      return { right: li.getBoundingClientRect().right, menu: menu.right, scroll: box.scrollWidth, client: box.clientWidth };
    })()`);
    expect(row.scroll).toBeLessThanOrEqual(row.client);
    expect(row.right).toBeLessThanOrEqual(390);
    expect(row.menu).toBeLessThanOrEqual(390);
  }, 30_000);
});
