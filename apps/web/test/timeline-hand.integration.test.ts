import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";
import { bar, go, hand, PANEL, pick, q, rows, saved, versions } from "./hand-page.ts";

/**
 * Editing by hand where it lost or spoiled a change (#915, #918, #931, #957),
 * in the pinned headless Chrome on the in-page fake server (`?fake`).
 */

const value = (page: Page, name: string) => page.eval<string>(`${hand(name)}.value`);
const box = (page: Page, expression: string) =>
  page.eval<{ x: number; y: number; left: number; width: number }>(`(() => {
    const b = ${expression}.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, left: b.left, width: b.width };
  })()`);
const click = async (page: Page, expression: string) => {
  const at = await box(page, expression);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
};
/** Where the marker is along the Clips row, in %. */
const marker = (page: Page) =>
  page.eval<number>(`parseFloat(${q('[data-row="Clips"] > span.bg-destructive')}.style.left)`);
/** Sends a pointer event of the mouse's id to a clip's handle, `dx` px from its middle. */
const pointer = (page: Page, type: string, dx: number, o: object = {}) =>
  page.eval(`(() => {
    const h = ${q('[data-handle="end"]')};
    const b = h.getBoundingClientRect();
    window.atX ??= b.left + b.width / 2;
    h.dispatchEvent(new PointerEvent("${type}", { pointerId: 1, button: 0, bubbles: true,
      clientX: window.atX + ${dx}, clientY: b.top + b.height / 2, ...${JSON.stringify(o)} }));
  })()`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("editing by hand loses nothing", () => {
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

  const open = async (hash = "#t2", size = { width: 1440, height: 900 }) => {
    const page = await chrome.open("about:blank");
    await page.view(size);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };

  test("a text of two lines keeps them (#915)", async () => {
    const page = await open();
    await rows(page);
    await page.eval(`${q('[data-row="Text"] button')}.click()`);
    await page.until(hand("Words"));
    const start = await versions(page);
    /** A key on the field; false when the field kept the browser from acting on it. */
    const enter = (shift: boolean) =>
      page.eval<boolean>(
        `${hand("Words")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: ${shift}, bubbles: true, cancelable: true }))`,
      );

    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.select()`);
    await page.text("NEW EPISODE\nEvery Friday");
    expect(await enter(true)).toBe(true);
    expect(await versions(page)).toBe(start);
    expect(await enter(false)).toBe(false);
    await saved(page, start);
    expect(await value(page, "Words")).toBe("NEW EPISODE\nEvery Friday");

    // Typed into and left, the line break is still there.
    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.setSelectionRange(99, 99)`);
    await page.text("!");
    await page.eval(`${hand("Words")}.blur()`);
    await saved(page, start + 1);
    expect(await value(page, "Words")).toBe("NEW EPISODE\nEvery Friday!");

    // Focus without typing changes nothing.
    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.blur()`);
    await Bun.sleep(300);
    expect(await versions(page)).toBe(start + 2);

    // A long text scrolls in its field, on a phone too, and pushes nothing off the panel.
    await page.view({ width: 390, height: 844 });
    await page.click("Tabs", "header button");
    await page.until(hand("Words"));
    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.select()`);
    await page.text(`${"unbroken".repeat(30)}\n${"a long line of words ".repeat(20)}`);
    expect(await page.eval<number>(`${hand("Words")}.offsetHeight`)).toBeLessThanOrEqual(112);
    expect(
      await page.eval<boolean>(
        `${PANEL}.scrollWidth > ${PANEL}.clientWidth || document.documentElement.scrollWidth > innerWidth`,
      ),
    ).toBe(false);
  }, 30_000);

  test("a slip or another button on a trim handle trims nothing (#918)", async () => {
    const page = await open();
    await rows(page);
    await pick(page, "Clips", "Why Lisbon");
    const start = await versions(page);
    const drag = async (moves: number[], o: object = {}) => {
      await page.eval("delete window.atX");
      await pointer(page, "pointerdown", 0, o);
      for (const dx of moves) await pointer(page, "pointermove", dx, o);
      await pointer(page, "pointerup", moves.at(-1) ?? 0, o);
    };

    await drag([-2], { pointerType: "pen" });
    await drag([-30], { button: 2 });
    await Bun.sleep(400);
    expect(await versions(page)).toBe(start);

    // A small drag trims, and so does one that goes out and comes back close to where it began.
    await drag([-8], { pointerType: "touch" });
    await saved(page, start);
    const first = Number(await value(page, "Ends at"));
    expect(first).toBeLessThan(61);
    await page.until(`!${hand("Ends at")}.disabled`);
    await drag([-60, -3]);
    await saved(page, start + 1);
    await page.until(`Number(${hand("Ends at")}.value) < ${first}`);
  }, 30_000);

  test("a click before the player has loaded stays (#931)", async () => {
    const page = await open("#t1");
    // The first conversation's own video loads before the listener is there.
    await page.until(`${PANEL}.querySelector("video")?.readyState >= 1`);
    // The click is made as the picture's size arrives, which is before its metadata does.
    await page.eval(`document.addEventListener("resize", () => {
      ${bar("Clips", "Last word")}.click();
      window.clicked = true;
    }, { capture: true, once: true })`);
    await go(page, "Colour pass");
    await page.until("window.clicked");
    await page.until(`${PANEL}.querySelector("video").readyState >= 1`);
    await Bun.sleep(300);
    // The render is 2 s of a 96 s timeline, so the player stops at its end and the marker doesn't.
    expect(await marker(page)).toBeGreaterThan(50);

    // Where the timeline sent this video says nothing about a render of another one.
    const which = `${PANEL}.querySelector('[aria-label="Which video"]')`;
    await page.eval(`${which}.click()`);
    await page.until(`document.querySelector('[role="option"]')`);
    await page.eval(
      `[...document.querySelectorAll('[role="option"]')].find((o) => o.innerText === "Short").click()`,
    );
    await page.click("Add from the library", "#review-panel button");
    const lib = `[...document.querySelectorAll('[role="dialog"]')].find((d) => d.querySelector("[data-group]"))`;
    const add = `${lib}?.querySelector('button[aria-label$="to the timeline"]')`;
    await page.until(add);
    await page.eval(`${add}.click()`);
    await page.until(`${PANEL}.querySelector("video")?.getAttribute("aria-label") === "Preview"
      && ${which}.innerText === "Short" && ${q('[data-row="Clips"] button')}`);
    await page.until(`${PANEL}.querySelector("video").readyState >= 1
      && !${PANEL}.querySelector('[role="progressbar"]')`);
    await page.until(`parseFloat(${q('[data-row="Clips"] > span.bg-destructive')}.style.left) < 1`);
  }, 30_000);
});
