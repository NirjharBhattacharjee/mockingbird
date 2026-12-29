import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page, SETTLED, saveGrade } from "./browser.ts";
import { bar, history, pick, press, rows } from "./hand-page.ts";
import { servePage } from "./serve.ts";

/** An unsaved grade is asked about only while it can still be saved, and never lost (#952). */

const status = `(document.querySelector("#dock [role=status]")?.textContent ?? "")`;
/** Whether closing the page would ask first. */
const asks = `!window.dispatchEvent(new Event("beforeunload", { cancelable: true }))`;
const unsaved = `${status} === "Unsaved on clip 1"`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("unsaved grades", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const colour = async (page: Page) => {
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
  };
  /** Thread t2 on Colour with Warm film unsaved on clip 1. */
  const graded = async () => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1600, height: 1000 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await colour(page);
    await page.until(SETTLED);
    await page.click("Warm film", "#dock-panel button");
    await page.until(unsaved);
    expect(await page.eval<boolean>(asks)).toBe(true);
    return page;
  };

  test("a save that lands after Colour is left asks no more", async () => {
    const page = await graded();
    await page.eval("window.holdEdit = true");
    await saveGrade(page);
    await dockShows(page, "Timeline");
    await page.eval("window.holdEdit = false");
    await page.until(`!(${asks})`, 10_000);
  }, 60_000);

  test("deleting the conversation asks no more", async () => {
    const page = await graded();
    const more = `document.querySelector('button[aria-label="More for Colour pass"]')`;
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const r = ${more}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    await page.click("Delete", '[role="menuitem"]');
    await page.until(
      `[...document.querySelectorAll('[role="dialog"] button')].some((b) => b.innerText.trim() === "Delete" && !b.disabled)`,
    );
    await page.click("Delete", '[role="dialog"] button');
    await page.until(`!(${asks})`);
  }, 60_000);

  test("a deleted clip's grade is hidden, and going back brings it up again", async () => {
    const page = await graded();
    await dockShows(page, "Timeline");
    await rows(page);
    await pick(page, "Clips", "Opening line");
    await press(page, "Delete");
    await page.until(`!${bar("Clips", "Opening line")}`);
    await page.until(`!(${asks})`);
    await history(page);
    await page.click("Go back to this", "#review-panel button");
    await page.click("Go back", '[role="dialog"] button');
    await colour(page);
    await page.until(unsaved, 10_000);
    expect(await page.eval<boolean>(asks)).toBe(true);
  }, 60_000);

  test("a draft from another file of the same clip id is left off this clip", async () => {
    const page = await graded();
    const moved = await page.eval<string>(`(() => {
      const k = Object.keys(sessionStorage).find((k) => k.startsWith("mockingbird:grade:"));
      const [[key, draft]] = Object.entries(JSON.parse(sessionStorage.getItem(k)));
      const moved = key.replace("Opening line", "Other take");
      sessionStorage.setItem(k, JSON.stringify({ [moved]: draft }));
      window.old = true;
      location.reload();
      return moved;
    })()`);
    expect(moved).toContain("Other take");
    await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
    await colour(page);
    await page.until(SETTLED);
    await page.until(`!(${asks})`);
    expect(await page.eval<string>(status)).not.toContain("Unsaved");
  }, 60_000);
});
