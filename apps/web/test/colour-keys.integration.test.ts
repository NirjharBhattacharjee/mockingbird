import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page, SETTLED, sideShows } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The Colour tab's sliders and keys (#956), in the pinned headless Chrome on the in-page fake
 * server (`?fake`): the arrows move every slider, Cmd or Ctrl+S saves from a field of the tab's
 * own, a drag the system takes away ends, and playing across a cut asks for no look's picture.
 */

type Op = { op: string; id: string; grade: Record<string, unknown> | null };
const ops = (page: Page) => page.eval<Op[]>("window.fakeGradeOps");
const slider = (name: string) => `document.querySelector('[role="slider"][aria-label="${name}"]')`;
const now = (page: Page, name: string) =>
  page.eval<number>(`Number(${slider(name)}.getAttribute("aria-valuenow"))`);
const LUT = `document.querySelector('select[aria-label="LUT"]')`;
/** Presses Cmd+S wherever the keyboard's focus is; true when the page took it from the browser. */
const cmdS = (page: Page) =>
  page.eval<boolean>(
    `!document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "s", metaKey: true }))`,
  );
/** Two frames, so what an event changed is drawn. */
const drawn = (page: Page) =>
  page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the colour tab's sliders and keys", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async () => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1600, height: 1000, dark: true });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
    await page.until(SETTLED);
    await page.eval("window.fakeGradeOps = []");
    return page;
  };
  const view = async (page: Page, name: string) => {
    await page.click(name, '#dock-panel [role="tab"]');
    await page.until(
      `document.querySelector('#dock-panel [role="tabpanel"][aria-label="${name}"]')`,
    );
  };
  /** Presses an arrow on a slider, `times` over, each drawn before the next. */
  const press = async (page: Page, name: string, times: number, altKey = false) => {
    await page.eval(`${slider(name)}.focus()`);
    for (let n = 0; n < times; n++) {
      await page.eval(
        `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "ArrowRight", altKey: ${altKey} }))`,
      );
      await drawn(page);
    }
  };

  test("the arrows move the small and the wide settings, and Alt moves them finely", async () => {
    const page = await open();
    await press(page, "Temp", 3, true);
    expect(await now(page, "Temp")).toBeCloseTo(0.3, 6);
    await view(page, "Finish");
    for (const [name, step] of [
      ["Halation spread", 0.049 / 200],
      ["Halation hue", 60 / 200],
      ["Bloom spread", 0.095 / 200],
      ["Diffusion spread", 0.049 / 200],
    ] as const) {
      await page.eval(
        `document.querySelector('[aria-label="${name.split(" ")[0]} settings"]').click()`,
      );
      await page.until(`document.querySelector('[role="slider"][aria-label="${name}"]')`);
      const was = await now(page, name);
      await press(page, name, 20);
      const moved = (await now(page, name)) - was;
      // Each press is rounded, by no more than a tenth of a step.
      expect(moved).toBeGreaterThan(step * 18);
      expect(moved).toBeLessThan(step * 22);
      // The number beside it says the same, not one cut short.
      expect(
        await page.eval<string>(
          `document.querySelector('[aria-label="${name}, as a number"]').value`,
        ),
      ).toBe(String(await now(page, name)));
      expect(
        await page.eval<boolean>(
          `(() => { const i = document.querySelector('[aria-label="${name}, as a number"]'); return i.scrollWidth <= i.clientWidth; })()`,
        ),
      ).toBe(true);
    }
  }, 60_000);

  test("Cmd+S saves with the LUT list or a half-typed number focused, not from the chat", async () => {
    const page = await open();
    await page.eval(
      `(() => { const s = ${LUT}; s.focus(); s.value = "moody-teal"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`,
    );
    await drawn(page);
    // From the message box it's the browser's own.
    await page.eval(`document.querySelector("#message").focus()`);
    expect(await cmdS(page)).toBe(false);
    await page.eval(`${LUT}.focus()`);
    expect(await cmdS(page)).toBe(true);
    await page.until("window.fakeGradeOps.length === 1");
    expect((await ops(page))[0]?.grade).toEqual({ lut: "moody-teal" });
    await page.until(SETTLED);

    const field = `document.querySelector('[aria-label="Exposure, as a number"]')`;
    await page.eval(`${field}.focus()`);
    await page.text("1.5");
    expect(await cmdS(page)).toBe(true);
    await page.until("window.fakeGradeOps.length === 2");
    expect((await ops(page))[1]?.grade).toEqual({ lut: "moody-teal", exposure: 1.5 });
  }, 30_000);

  test("a drag the system takes away leaves nothing following the pointer", async () => {
    const page = await open();
    await page.eval(
      `document.addEventListener("pointerdown", (e) => { window.held = e.pointerId; }, true)`,
    );
    /** Drags `el` to the right, then loses the pointer as a cancelled touch does: no pointerup. */
    const cancel = async (el: string, read: string) => {
      await page.eval(`${el}.scrollIntoView({ block: "center" })`);
      await drawn(page);
      const b = await page.eval<{ x: number; y: number; w: number }>(
        `(() => { const b = ${el}.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width }; })()`,
      );
      await page.mouse("move", b.x, b.y);
      await page.mouse("down", b.x, b.y);
      await page.mouse("move", b.x + b.w * 0.2, b.y);
      await drawn(page);
      await page.eval(`${el}.releasePointerCapture(window.held)`);
      await page.mouse("move", b.x + b.w * 0.21, b.y);
      await drawn(page);
      const left = await page.eval<string>(read);
      await page.mouse("move", b.x - b.w * 0.2, b.y);
      await drawn(page);
      const after = await page.eval<string>(read);
      await page.mouse("up", b.x - b.w * 0.2, b.y);
      return { left, after };
    };
    const contrast = await cancel(
      slider("Contrast"),
      `${slider("Contrast")}.getAttribute("aria-valuenow")`,
    );
    expect(Number(contrast.left)).toBeGreaterThan(1.8);
    expect(contrast.after).toBe(contrast.left);

    await view(page, "Hex");
    const gain = `document.querySelector('[data-wheel="gain"]')`;
    const wheel = await cancel(gain, `${gain}.getAttribute("aria-valuetext")`);
    expect(wheel.left).not.toBe("R 1, G 1, B 1");
    expect(wheel.after).toBe(wheel.left);

    await view(page, "Curves");
    const curve = await cancel(
      `document.querySelector('[role="application"][aria-label^="Luma curve"]')`,
      `document.querySelector('[aria-label="Luma curve points"]').value`,
    );
    expect(curve.left).not.toBe("");
    expect(curve.after).toBe(curve.left);

    // The wipe is on the side panel's Colour tab, below 1024 px.
    await page.view({ width: 1000, height: 1000, dark: true });
    await page.click("Tabs", "header button");
    await sideShows(page, "Colour");
    await page.click("Wipe", "#review-panel button");
    await page.until(`document.querySelectorAll("[data-wipe] img").length === 2`);
    const wipe = await cancel(
      `document.querySelector("[data-wipe]")`,
      `document.querySelector("[data-wipe-handle]").getAttribute("aria-valuenow")`,
    );
    expect(Number(wipe.left)).toBeGreaterThan(65);
    expect(wipe.after).toBe(wipe.left);
  }, 60_000);

  test("playing across a cut asks for no look's picture until it's paused", async () => {
    const page = await open();
    const pictures = `document.querySelectorAll('[role="toolbar"][aria-label="Look"] img').length`;
    await page.until(`${pictures} === 5`);
    // The fake makes each still in the page: a look's is 160 across.
    await page.eval(`(() => {
      const make = HTMLCanvasElement.prototype.toBlob;
      window.thumbs = 0;
      HTMLCanvasElement.prototype.toBlob = function (...a) {
        if (this.width === 160) window.thumbs++;
        return make.apply(this, a);
      };
    })()`);
    const video = (type: string) =>
      page.eval(`document.querySelector("video").dispatchEvent(new Event("${type}"))`);
    // Played and paused in one clip, its pictures stay and none is asked for again.
    await video("play");
    await Bun.sleep(300);
    await video("pause");
    await Bun.sleep(300);
    expect(await page.eval<number[]>(`[window.thumbs, ${pictures}]`)).toEqual([0, 5]);

    await video("play");
    // The fake's video is shorter than its first clip, so the strip crosses the cut.
    await page.eval(`document.querySelector('[aria-label^="Clip 2,"]').click()`);
    await page.until(`document.querySelector('[aria-label^="Clip 2,"]').ariaCurrent === "true"`);
    await Bun.sleep(500);
    expect(await page.eval<number[]>(`[window.thumbs, ${pictures}]`)).toEqual([0, 0]);
    await video("pause");
    await page.until(`${pictures} === 5`);
    expect(await page.eval<number>("window.thumbs")).toBe(5);
  }, 60_000);
});
