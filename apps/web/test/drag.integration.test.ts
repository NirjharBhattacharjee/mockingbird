import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/**
 * Dragging on the timeline (#407), in the pinned headless Chrome on the
 * in-page fake server (`?fake`): a text's and an overlay's ends, and a clip
 * to a new place. And a title dragged anywhere in the picture (#462). With
 * MOCKINGBIRD_SHOTS set to a folder, it saves a screenshot there of a clip
 * mid-drag.
 */

const PANEL = `document.querySelector('section[aria-label="Video"]')`;
const q = (selector: string) => `${PANEL}.querySelector(${JSON.stringify(selector)})`;
const versions = (page: Page) => page.eval<number>(`${PANEL}.querySelectorAll("ol > li").length`);
const clips = (page: Page) =>
  page.eval<string[]>(
    `[...${PANEL}.querySelectorAll('[data-row="Clips"] button')].map((b) => b.title)`,
  );
const bar = (row: string, label: string) => q(`[data-row="${row}"] button[aria-label^="${label}"]`);
const field = (page: Page, name: string) =>
  page.eval<number>(`Number(${q(`[data-hand="${name}"]`)}.value)`);
/**
 * Waits for one more version than `before`, and for its preview: until it's made, the picture
 * shown is of the edit before, and nothing in it can be selected (#569).
 */
const saved = async (page: Page, before: number) => {
  await page.until(`${PANEL}.querySelectorAll("ol > li").length === ${before + 1}`);
  await page.until(
    `!${PANEL}.querySelector('[role="progressbar"]') && ${PANEL}.querySelector("[data-picture]")`,
  );
};
/** The middle of what `expression` finds, and how wide its row is. */
const middle = (page: Page, expression: string, row: string) =>
  page.eval<{ x: number; y: number; row: number }>(`(() => {
    const b = ${expression}.getBoundingClientRect();
    const row = ${q(`[data-row="${row}"]`)}.getBoundingClientRect().width;
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, row };
  })()`);

/** Drags from `at` to `by` px along, in steps, and lets go. `during` runs before letting go. */
async function drag(page: Page, at: { x: number; y: number }, by: number, during?: () => unknown) {
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  for (const step of [0.25, 0.5, 0.75, 1]) await page.mouse("move", at.x + by * step, at.y);
  await during?.();
  await page.mouse("up", at.x + by, at.y);
}

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("dragging on timeline and picture", () => {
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
    await page.until(q('[data-row="Clips"] button'));
    await page.click("All rows", '[aria-label="Video"] button');
    await page.until(q('[data-row="Sound"]'));
    return page;
  };
  const pick = async (page: Page, row: string, label: string) => {
    await page.eval(`${bar(row, label)}.click()`);
    await page.until(`${bar(row, label)}.getAttribute("aria-pressed") === "true"`);
  };

  test("a text's and an overlay's ends have handles, and dragging one sets when it shows", async () => {
    const page = await open();
    const start = await versions(page);
    // The video is 96 s long.
    const length = 96;

    await pick(page, "Text", "Ana Duarte, designer");
    expect(
      await page.eval<number>(`${q('[data-row="Text"]')}.querySelectorAll("[data-handle]").length`),
    ).toBe(2);
    const to = await field(page, "Shows to");
    const end = await middle(page, q('[data-row="Text"] [data-handle="end"]'), "Text");
    const by = (40 / end.row) * length;
    await drag(page, end, 40, async () => {
      await page.until(`/^\\d+\\.\\d s$/.test(${q("[data-outline]")}?.innerText.trim())`);
      expect(await versions(page)).toBe(start);
    });
    await saved(page, start);
    await page.until(`!${q('[data-hand="Shows to"]')}.disabled`);
    expect(await field(page, "Shows to")).toBeCloseTo(to + by, 1);

    await pick(page, "Overlays", "Map of the city");
    const from = await field(page, "Shows from");
    const first = await middle(page, q('[data-row="Overlays"] [data-handle="start"]'), "Overlays");
    await drag(page, first, -30);
    await saved(page, start + 1);
    await page.until(`!${q('[data-hand="Shows from"]')}.disabled`);
    expect(await field(page, "Shows from")).toBeCloseTo(from - (30 / first.row) * length, 1);

    // A sound has no ends to drag: its length is its file's.
    await pick(page, "Sound", "Soft piano");
    expect(await page.eval<number>(`${PANEL}.querySelectorAll("[data-handle]").length`)).toBe(0);
  }, 30_000);

  test("a clip dragged along the timeline moves to where it's let go", async () => {
    const page = await open();
    const start = await versions(page);
    expect(await clips(page)).toEqual([
      "Opening line",
      "Why Lisbon",
      "The laugh",
      "Moving here",
      "Last word",
    ]);

    // A few px is still a click: nothing moves.
    const first = await middle(page, bar("Clips", "Opening line"), "Clips");
    await drag(page, first, 3);
    await Bun.sleep(300);
    expect(await versions(page)).toBe(start);

    // Past the middle of "Moving here": a line shows the gap it goes into, and letting go moves it.
    const target = await middle(page, bar("Clips", "Moving here"), "Clips");
    await drag(page, first, target.x + 10 - first.x, async () => {
      await page.until(q("[data-slot]"));
      const shots = process.env.MOCKINGBIRD_SHOTS;
      if (shots) {
        mkdirSync(shots, { recursive: true });
        await page.shot(join(shots, "drag-clip.png"));
      }
    });
    await saved(page, start);
    expect(await clips(page)).toEqual([
      "Why Lisbon",
      "The laugh",
      "Moving here",
      "Opening line",
      "Last word",
    ]);
    expect(await page.eval<boolean>(`!${q("[data-slot]")}`)).toBe(true);

    // Back to the front, from the timeline with its rows shut.
    await page.click("Fewer rows", '[aria-label="Video"] button');
    const moved = await middle(page, bar("Clips", "Opening line"), "Clips");
    const lead = await middle(page, bar("Clips", "Why Lisbon"), "Clips");
    await drag(page, moved, lead.x - 10 - moved.x);
    await saved(page, start + 1);
    expect((await clips(page))[0]).toBe("Opening line");
  }, 30_000);

  test("a title dragged anywhere in the picture, nudged, and a drag that loses the pointer", async () => {
    const page = await open();
    const start = await versions(page);
    // The title shows from 0:01 to 0:06 of the 96 s video.
    const row = await middle(page, q('[data-row="Clips"]'), "Clips");
    await page.mouse("down", row.x - row.row / 2 + (row.row * 3) / 96, row.y);
    await page.mouse("up", row.x - row.row / 2 + (row.row * 3) / 96, row.y);
    const title = q('[data-mark="text"][data-id="x1"]');
    await page.until(title);
    const where = () =>
      page.eval<{ x: number; y: number; w: number; h: number }>(`(() => {
        const p = ${q("[data-picture]")}.getBoundingClientRect();
        const r = ${title}.firstElementChild.getBoundingClientRect();
        return { x: (r.left + r.width / 2 - p.left) / p.width, y: (r.top + r.height / 2 - p.top) / p.height, w: p.width, h: p.height };
      })()`);
    const was = await where();
    const at = await middle(page, title, "Clips");

    // To the left third, and a little down: one change, with both x and y.
    const to = { x: at.x + (1 / 3 - was.x) * was.w, y: at.y + 0.1 * was.h };
    await page.mouse("move", at.x, at.y);
    await page.mouse("down", at.x, at.y);
    for (const step of [0.25, 0.5, 0.75, 1]) {
      await page.mouse("move", at.x + (to.x - at.x) * step, at.y + (to.y - at.y) * step);
    }
    await page.mouse("up", to.x, to.y);
    await saved(page, start);
    const moved = await where();
    expect(moved.x).toBeCloseTo(1 / 3, 1);
    expect(moved.y).toBeCloseTo(was.y + 0.1, 1);
    expect(await page.eval<string>(`${title}.getAttribute("aria-pressed")`)).toBe("true");

    // The left arrow moves it across.
    await page.eval(`${title}.focus()`);
    await page.eval(
      `${title}.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }))`,
    );
    await saved(page, start + 1);
    const nudged = await where();
    expect(nudged.x).toBeCloseTo(moved.x - 0.01, 2);
    expect(nudged.y).toBeCloseTo(moved.y, 2);

    // A drag that loses the pointer mid-way sends nothing, and the outline goes back.
    const from = await middle(page, title, "Clips");
    await page.mouse("move", from.x, from.y);
    await page.mouse("down", from.x, from.y);
    await page.mouse("move", from.x + 60, from.y + 40);
    await page.eval(`${title}.releasePointerCapture(1)`);
    await page.mouse("move", from.x + 90, from.y + 60);
    // Let go over the title again, so the release is a click on it.
    await page.mouse("move", from.x + 10, from.y);
    await page.mouse("up", from.x + 10, from.y);
    await Bun.sleep(800);
    expect(await versions(page)).toBe(start + 2);
    expect((await where()).x).toBeCloseTo(nudged.x, 2);

    // The release didn't let go of the title. The next click does.
    expect(await page.eval<string>(`${title}.getAttribute("aria-pressed")`)).toBe("true");
    await page.mouse("move", from.x, from.y);
    await page.mouse("down", from.x, from.y);
    await page.mouse("up", from.x, from.y);
    await page.until(`${title}.getAttribute("aria-pressed") === "false"`);
    expect(await versions(page)).toBe(start + 2);
  }, 30_000);
});
