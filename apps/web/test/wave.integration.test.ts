import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { launch, Page } from "./browser.ts";
import { serveScript } from "./serve.ts";

/** A sound wave by itself in the pinned Chrome: how much of it is drawn, and where. */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a sound wave", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let page: Page;

  beforeAll(async () => {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "wave-page.tsx")],
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const served = await serveScript((await built.outputs[0]?.text()) ?? "");
    ({ chrome, close } = served);
    page = await chrome.open(`http://127.0.0.1:${served.server.port}/`);
    await page.until("!!window.show");
  });
  afterAll(() => close?.());

  /** What a wave says of itself once a frame has been drawn, and where on its bar its path is. */
  const read = (id: string) =>
    page.eval<{
      state: string;
      start: number;
      end: number;
      from: number;
      box: DOMRect;
    }>(`(async () => {
      for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
      const el = document.querySelector('[data-wave="${id}"]');
      const { x, y, width, height } = el.querySelector("path").getBBox();
      const { state, start, end, from } = el.dataset;
      return { state, start: +start, end: +end, from: +from, box: { x, y, width, height } };
    })()`);
  /** How tall the wave is, in px, at a second of the finished video. */
  const tallAt = (id: string, second: number) =>
    page.eval<number>(`(() => {
      const el = document.querySelector('[data-wave="${id}"]');
      const path = el.querySelector("path");
      const at = el.createSVGPoint();
      at.x = (${second} / 3600) * el.clientWidth;
      let tall = 0;
      for (at.y = 0.25; at.y < el.clientHeight; at.y += 0.5) tall += path.isPointInFill(at) / 2;
      return tall;
    })()`);

  test("zoomed out it's all drawn, music from what's skipped, and one that failed is a line", async () => {
    await page.eval("window.show(1)");
    await page.until(`document.querySelectorAll('[data-state="drawn"]').length === 2`);
    expect(await read("c0")).toMatchObject({ state: "drawn", start: 0, end: 3600, from: 0 });
    expect(await tallAt("c0", 904)).toBeGreaterThan(35);
    expect(await tallAt("c0", 1000)).toBeLessThanOrEqual(1.5);
    // Ten minutes of the music are skipped, so its loud ten seconds come that much sooner.
    expect(await tallAt("s", 304)).toBeGreaterThan(35);
    expect(await tallAt("s", 904)).toBeLessThanOrEqual(1.5);
    // It's twenty minutes long and starts over, so they come round again, and again.
    for (const at of [1504, 2704]) expect(await tallAt("s", at)).toBeGreaterThan(35);
    expect(await tallAt("s", 2104)).toBeLessThanOrEqual(1.5);
    const gone = await read("gone");
    expect(gone.state).toBe("none");
    expect(gone.box).toMatchObject({ width: 1000, height: 1 });
  });

  test("an hour zoomed in 32 times is drawn only round the view, and follows a scroll and a zoom", async () => {
    await page.eval("window.show(32)");
    const near = await read("c0");
    expect(near.box.width).toBeLessThanOrEqual(2000);
    expect(near.start).toBe(0);
    // 8 px a second: the loud ten seconds are at 7200 px.
    await page.eval(`document.querySelector("#scroller").scrollLeft = 32_000 * 0.25 - 500`);
    const far = await read("c0");
    expect(far.box.x).toBeLessThanOrEqual(7500);
    expect(far.box.x + far.box.width).toBeGreaterThanOrEqual(8500);
    expect(far.box.width).toBeLessThanOrEqual(2002);
    expect(far.start).toBeCloseTo((far.box.x / 32_000) * 3600, 0);
    expect(await tallAt("c0", 904)).toBeGreaterThan(35);
    expect(await tallAt("c0", 912)).toBeLessThanOrEqual(1.5);
    await page.eval("window.show(16)");
    expect((await read("c0")).box.width).toBeLessThanOrEqual(2002);
    expect(await tallAt("c0", 912)).toBeLessThanOrEqual(1.5);
  });
});
