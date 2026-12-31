import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, SETTLED } from "./browser.ts";
import { servePage } from "./serve.ts";

/** A drag on a slider whose range follows its value, Temp past 100 (#1386), on the fake server. */

const FIELD = `document.querySelector('[aria-label="Temp, as a number"]')`;
const SLIDER = `document.querySelector('[role="slider"][aria-label="Temp"]')`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the Temp slider past 100", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  test("a drag keeps the range it started on", async () => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1600, height: 1000, dark: true });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
    await page.until(SETTLED);
    // A value past the field's own range comes from a grade, here the fake agent's.
    await page.eval(`window.agentGrade = { c1: { temperature: -200 } }`);
    await page.type("#message", "Warm it");
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Send").click()`,
    );
    await page.until(`${FIELD}.value === "-200"`, 10_000);

    await page.eval(`${SLIDER}.scrollIntoView({ block: "center" })`);
    await page.until(SETTLED);
    const bar = await page.eval<{ x: number; y: number; w: number }>(
      `(() => { const r = ${SLIDER}.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; })()`,
    );
    await page.mouse("move", bar.x + 1, bar.y);
    await page.mouse("down", bar.x + 1, bar.y);
    // On -200 to 200, a quarter of the way along is -100, however the value got there.
    for (const part of [0.11, 0.18, 0.25]) {
      await page.mouse("move", bar.x + bar.w * part, bar.y);
      const want = -200 + 400 * part;
      await page.until(`Math.abs(Number(${FIELD}.value) - ${want}) < 3`, 2_000);
    }
    await page.mouse("up", bar.x + bar.w * 0.25, bar.y);
    // Let go, it runs to what it holds now.
    await page.until(`${SLIDER}.getAttribute("aria-valuemin") === "-100"`);
    expect(Number(await page.eval<string>(`${FIELD}.value`))).toBeCloseTo(-100, -1);
  }, 30_000);
});
