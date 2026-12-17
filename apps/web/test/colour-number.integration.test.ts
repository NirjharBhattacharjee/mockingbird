import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page, SETTLED, saveGrade } from "./browser.ts";

/**
 * The Colour tab's number fields and its controls shut mid-change (#559), in
 * the pinned headless Chrome on the in-page fake server (`?fake`). The grade
 * ops the page sends are read from `window.fakeGradeOps`.
 */

type Op = { op: string; id: string; grade: Record<string, unknown> | null };
const ops = (page: Page) => page.eval<Op[]>("window.fakeGradeOps");
const SLIDER = `document.querySelector('[role="slider"][aria-label="Exposure"]')`;
const EXPOSURE = `document.querySelector('[aria-label="Exposure, as a number"]')`;
const key = (page: Page, k: string) =>
  page.eval(
    `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "${k}" }))`,
  );
const field = (page: Page) => page.eval<string>(`${EXPOSURE}.value`);
/** Focuses the Exposure number and types `text` over what's in it. */
const typeIn = async (page: Page, text: string) => {
  await page.eval(`${EXPOSURE}.focus()`);
  await page.eval(`${EXPOSURE}.select()`);
  await page.text(text);
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the colour tab's number fields", () => {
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

  const open = async (id: string) => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1600, height: 1000, dark: true });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#${id}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.eval(
      `document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, altKey: true, key: "3", code: "Digit3" }))`,
    );
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
    await page.until(SETTLED);
    await page.eval("window.fakeGradeOps = []");
    return page;
  };

  test("the arrows show each step, and Save grade sends the last one", async () => {
    const page = await open("t2");
    await page.eval(`${EXPOSURE}.focus()`);
    const start = Number(await field(page));
    for (let n = 1; n <= 3; n++) {
      await key(page, "ArrowUp");
      // 200 steps across the range of -5 to 5.
      await page.until(`${EXPOSURE}.value === "${Math.round((start + n * 0.05) * 1000) / 1000}"`);
    }
    expect(await ops(page)).toEqual([]);
    await page.eval(`${EXPOSURE}.blur()`);
    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    expect(await ops(page)).toEqual([
      { op: "grade", id: "c1", grade: { exposure: Math.round((start + 0.15) * 1000) / 1000 } },
    ]);
    await Bun.sleep(300);
    expect(await ops(page)).toHaveLength(1);
    // A fine step up and back down again is a number, never the sentence for a bad one.
    await page.eval(`${EXPOSURE}.focus()`);
    const fine = (key: string) =>
      page.eval(
        `${EXPOSURE}.dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", altKey: true, bubbles: true, cancelable: true }))`,
      );
    for (let n = 0; n < 3; n++) await fine("ArrowUp");
    for (let n = 0; n < 3; n++) await fine("ArrowDown");
    expect(Number(await field(page))).toBeCloseTo(start + 0.15, 6);
  }, 30_000);

  test("Escape puts the saved number back and saves nothing", async () => {
    const page = await open("t2");
    await typeIn(page, "1");
    await key(page, "Escape");
    await Bun.sleep(300);
    expect(await field(page)).toBe("0");
    expect(await ops(page)).toEqual([]);
  }, 30_000);

  test("a decimal comma works, and a refusal says why", async () => {
    const page = await open("t2");
    await typeIn(page, "1,5");
    await page.key("Enter");
    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    expect((await ops(page))[0]?.grade).toEqual({ exposure: 1.5 });
    await page.until(SETTLED);
    for (const bad of ["abc", "", "Infinity"]) {
      await typeIn(page, bad);
      await page.key("Enter");
      await page.until(`document.querySelector('#dock-panel [role="alert"]')`);
      expect(
        await page.eval<string>(`document.querySelector('#dock-panel [role="alert"]').innerText`),
      ).toContain("That isn't a number.");
      expect(await field(page)).toBe("1.5");
      // Typing again clears the sentence.
      await page.eval(`${EXPOSURE}.focus()`);
      await page.text("1");
      await page.until(`!document.querySelector('#dock-panel [role="alert"]')`);
      await key(page, "Escape");
    }
    expect(await ops(page)).toHaveLength(1);
  }, 30_000);

  test("a change made as the agent starts working stays unsaved, and nothing is sent", async () => {
    const page = await open("t2");
    const box = await page.eval<{ x: number; y: number; w: number }>(`(() => {
      const b = ${SLIDER}.getBoundingClientRect();
      return { x: b.left, y: b.top + b.height / 2, w: b.width };
    })()`);
    await page.mouse("move", box.x + box.w / 2, box.y);
    await page.mouse("down", box.x + box.w / 2, box.y);
    await page.mouse("move", box.x + box.w * 0.8, box.y);
    await page.until(`${SLIDER}.getAttribute("aria-valuenow") !== "0"`);
    // The agent starts, as a message sent in the middle of the drag does.
    await page.type("#message", "Make it warmer");
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Send").click()`,
    );
    await page.until(`${SLIDER}.getAttribute("aria-disabled") === "true"`);
    await page.mouse("move", box.x + box.w * 0.9, box.y);
    await page.mouse("up", box.x + box.w * 0.9, box.y);
    await Bun.sleep(300);
    // The move up to when the controls shut is held, unsaved, and Save grade waits for the agent.
    expect(await page.eval<string>(`${SLIDER}.getAttribute("aria-valuenow")`)).not.toBe("0");
    expect(
      await page.eval<boolean>(
        `document.querySelector('[aria-label^="Clip 1,"][aria-label$="unsaved"]') !== null`,
      ),
    ).toBe(true);
    await saveGrade(page);
    await Bun.sleep(300);
    expect(await ops(page)).toEqual([]);
  }, 30_000);
});
