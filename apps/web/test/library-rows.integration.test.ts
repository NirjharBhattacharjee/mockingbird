import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch } from "./browser.ts";

/**
 * The library's rows at a phone's width, on the in-page fake server in the
 * pinned headless Chrome (#559).
 */

const LIB = `[...document.querySelectorAll('[role="dialog"]')].find((d) => d.querySelector("[data-group]"))`;
const LONG = `Recording 2024-11-03 at 14.22.07 - interview final take 2 with the long name that goes on and on.wav`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the library's rows (integration)", () => {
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
    await chrome?.close();
    server?.stop(true);
  });

  test("a music row with a long name stays inside a phone's screen, its menu in reach", async () => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 390, height: 800 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.eval(`document.querySelector('button[aria-label="Show projects"]').click()`);
    await page.eval(
      `document.querySelector('nav button[aria-label="Library of Lisbon interview"]').click()`,
    );
    await page.until(`${LIB}?.querySelector("[data-group]")`);
    await page.eval(`(() => {
      const files = new DataTransfer();
      files.items.add(new File(["x"], ${JSON.stringify(LONG)}));
      const input = ${LIB}.querySelector('input[type="file"]');
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await page.until(`${LIB}.innerText.includes("Recording 2024")`);
    const row = await page.eval<{
      right: number;
      menu: number;
      scroll: number;
      client: number;
    }>(`(() => {
      const li = [...${LIB}.querySelectorAll('[data-group="Music"] li')].find((l) => l.innerText.includes("Recording 2024"));
      const menu = li.querySelector('button[aria-label^="More for"]').getBoundingClientRect();
      const box = ${LIB}.querySelector(".overflow-y-auto");
      return { right: li.getBoundingClientRect().right, menu: menu.right, scroll: box.scrollWidth, client: box.clientWidth };
    })()`);
    expect(row.scroll).toBeLessThanOrEqual(row.client);
    expect(row.right).toBeLessThanOrEqual(390);
    expect(row.menu).toBeLessThanOrEqual(390);
  }, 30_000);
});
