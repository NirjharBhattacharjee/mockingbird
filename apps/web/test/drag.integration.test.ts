import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/**
 * Dragging on the timeline (#407), in the pinned headless Chrome on the
 * in-page fake server (`?fake`): a text's and an overlay's ends, and a clip
 * to a new place. With MOCKINGBIRD_SHOTS set to a folder, it saves a
 * screenshot there of a clip mid-drag.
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
const saved = (page: Page, before: number) =>
  page.until(`${PANEL}.querySelectorAll("ol > li").length === ${before + 1}`);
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

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("dragging on the timeline", () => {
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
});
