import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";
import { q } from "./hand-page.ts";

/**
 * The timeline's keys where a person's hands really are (#559): on a clip
 * they have just clicked. In the pinned headless Chrome on the in-page fake
 * server (`?fake`).
 */

const ROW = q('[data-row="Clips"]');
/** The fake's video is 96 s long. */
const LENGTH = 96;
/** Where the player is, in seconds, read off the red marker on the clips' row. */
const playhead = (page: Page) =>
  page.eval<number>(`parseFloat(${ROW}.lastElementChild.style.left) / 100 * ${LENGTH}`);
/** A key pressed wherever the keyboard's focus is. False when the page took it. */
const keydown = (page: Page, key: string) =>
  page.eval<boolean>(
    `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`,
  );
/** A click of the mouse `share` of the way along what `expression` finds. */
async function click(page: Page, expression: string, share = 0.5) {
  const at = await page.eval<{ x: number; y: number }>(`(() => {
    const b = ${expression}.getBoundingClientRect();
    return { x: b.left + b.width * ${share}, y: b.top + b.height / 2 };
  })()`);
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the timeline's keys", () => {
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

  const open = async () => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.until(`${ROW}?.querySelector("[data-bar]")`);
    return page;
  };

  test("Space and the arrows work on a clip the mouse has just clicked", async () => {
    const page = await open();
    // The fake's renders have no file to play, so a call to play is what's counted.
    await page.eval(
      `window.plays = 0; HTMLMediaElement.prototype.play = function () { window.plays++; return Promise.resolve(); }`,
    );
    const second = `${ROW}.querySelectorAll("[data-bar]")[1]`;
    await click(page, second, 0.75);
    await page.until(`${second}.getAttribute("aria-pressed") === "true"`);
    expect(await page.eval<boolean>(`document.activeElement === ${second}`)).toBe(true);
    const start = await page.eval<number>(`parseFloat(${second}.style.left) / 100 * ${LENGTH}`);
    const at = await playhead(page);
    expect(at).toBeGreaterThan(start + 1);

    // Right steps a frame from where the click put the player.
    expect(await keydown(page, "ArrowRight")).toBe(false);
    await page.until(
      `Math.abs(parseFloat(${ROW}.lastElementChild.style.left) / 100 * ${LENGTH} - ${at + 1 / 30}) < 0.001`,
    );
    // Space plays, and the player stays where it is: the clip isn't pressed again.
    expect(await keydown(page, " ")).toBe(false);
    expect(await page.eval<number>("window.plays")).toBe(1);
    await Bun.sleep(100);
    expect(await playhead(page)).toBeCloseTo(at + 1 / 30, 3);

    // A clip the keyboard moved to is a button being driven from the keyboard: Space is its own.
    await page.key("Tab");
    expect(
      await page.eval<boolean>(
        `document.activeElement !== ${second} && "bar" in document.activeElement.dataset && document.activeElement.matches(":focus-visible")`,
      ),
    ).toBe(true);
    expect(await keydown(page, " ")).toBe(true);
    expect(await keydown(page, "ArrowRight")).toBe(true);
    expect(await page.eval<number>("window.plays")).toBe(1);
  }, 30_000);
});
