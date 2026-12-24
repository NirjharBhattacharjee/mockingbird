import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/**
 * The timeline and the versions in the dock (#541, #542), shown there as the
 * Video and Review tabs (#663), in the pinned headless Chrome on the in-page
 * fake server: Ctrl+scroll zooms the timeline, the keys step and
 * split, the wipe's handle follows a drag and the arrow keys. With
 * MOCKINGBIRD_SHOTS set to a folder, it saves each tab's page.
 */

const centre = (page: Page, expression: string) =>
  page.eval<{ x: number; y: number }>(`(() => {
    const b = ${expression}.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  })()`);
const keydown = (page: Page, on: string, init: string) =>
  page.eval(
    `${on}.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...${init} }))`,
  );
const clips = (page: Page) =>
  page.eval<number>(
    `document.querySelectorAll('#dock-panel [data-row="Clips"] [data-bar]').length`,
  );

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the dock's Video and Review tabs", () => {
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

  // The page before is closed, so a save it still has pending can't write over the next one's.
  let last: Page | undefined;
  /** The fake's second thread with the dock open on `tab`. */
  const open = async (tab: string) => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    const saved = JSON.stringify({ layout: { dock: true, tab } });
    await page.eval(`localStorage.setItem("mockingbird:prefs", ${JSON.stringify(saved)})`);
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    return page;
  };
  const shot = async (page: Page, name: string) => {
    const dir = process.env.MOCKINGBIRD_SHOTS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.shot(join(dir, name));
  };

  test("the timeline zooms about the pointer, steps by frame and splits at the player", async () => {
    const page = await open("timeline");
    const row = `document.querySelector('#dock-panel [data-row="Clips"]')`;
    await page.until(row);
    const zoom = () =>
      page.eval<number>(`Number(document.querySelector("#dock-panel [data-zoom]").dataset.zoom)`);
    const wide = () =>
      page.eval<number>(`document.querySelector("#dock-panel [data-zoom]").scrollWidth`);
    expect(await zoom()).toBe(1);
    const flat = await wide();

    // Ctrl and the wheel zoom in; the wheel alone doesn't.
    const at = await centre(page, row);
    const wheel = (init: string) =>
      page.eval(
        `${row}.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: ${at.x}, clientY: ${at.y}, ...${init} }))`,
      );
    await wheel(`{ deltaY: -100 }`);
    expect(await zoom()).toBe(1);
    await wheel(`{ ctrlKey: true, deltaY: -100 }`);
    await page.until(`Number(document.querySelector("#dock-panel [data-zoom]").dataset.zoom) > 2`);
    expect(await wide()).toBeGreaterThan(flat * 2);
    await shot(page, "timeline-tab.png");
    await wheel(`{ ctrlKey: true, deltaY: 1000 }`);
    await page.until(`document.querySelector("#dock-panel [data-zoom]").dataset.zoom === "1.00"`);

    // Right steps a frame at a time, and S cuts the clip under the player in two.
    const before = await clips(page);
    // The fake's video is 60 fps: twenty frames is a third of a second, far enough in to split.
    for (let i = 0; i < 20; i++) await keydown(page, "document.body", `{ key: "ArrowRight" }`);
    // Typing in a field leaves the keys alone.
    await page.eval(
      `document.body.append(Object.assign(document.createElement("input"), { id: "typed" }))`,
    );
    await keydown(page, `document.querySelector("#typed")`, `{ key: "s" }`);
    await Bun.sleep(200);
    expect(await clips(page)).toBe(before);
    // So does a control with focus: S on a button or a slider splits nothing.
    await page.eval(
      `document.body.append(Object.assign(document.createElement("button"), { id: "own" }))`,
    );
    await keydown(page, `document.querySelector("#own")`, `{ key: "s" }`);
    await Bun.sleep(200);
    expect(await clips(page)).toBe(before);
    await page.eval(`document.querySelector("#own").setAttribute("role", "slider")`);
    await keydown(page, `document.querySelector("#own")`, `{ key: "s" }`);
    await Bun.sleep(200);
    expect(await clips(page)).toBe(before);
    await keydown(page, "document.body", `{ key: "s" }`);
    await page.until(
      `document.querySelectorAll('#dock-panel [data-row="Clips"] [data-bar]').length === ${before + 1}`,
    );

    // A clicked clip bar keeps focus, and S still splits; so again at a new playhead.
    const bar = `document.querySelector('#dock-panel [data-row="Clips"] [data-bar]')`;
    await page.eval(`${bar}.focus()`);
    for (let i = 0; i < 20; i++) await keydown(page, "document.body", `{ key: "ArrowRight" }`);
    await keydown(page, bar, `{ key: "s" }`);
    await page.until(
      `document.querySelectorAll('#dock-panel [data-row="Clips"] [data-bar]').length === ${before + 2}`,
    );
    for (let i = 0; i < 20; i++) await keydown(page, "document.body", `{ key: "ArrowRight" }`);
    await keydown(page, `document.querySelector("#dock-panel [data-rows]")`, `{ key: "s" }`);
    await page.until(
      `document.querySelectorAll('#dock-panel [data-row="Clips"] [data-bar]').length === ${before + 3}`,
    );
  }, 30_000);

  test("a change's before and after wipe with the handle, and with the arrow keys", async () => {
    const page = await open("review");
    // A row of What changed opens to its wipe (#666).
    const row = (n: number) =>
      `document.querySelectorAll('#dock-panel [aria-label="What changed"] > li')[${n}]`;
    await page.until(row(0));
    await page.eval(`${row(0)}.querySelector("button").click()`);
    const handle = `${row(0)}.querySelector('[role="slider"]')`;
    await page.until(handle);
    await page.eval(`${handle}.scrollIntoView({ block: "center" })`);
    const value = () => page.eval<number>(`Number(${handle}.getAttribute("aria-valuenow"))`);
    expect(await value()).toBe(50);
    await shot(page, "review-tab.png");

    // The frame is the picture's shape, so a vertical video's wipe isn't drawn in a wide box.
    const frame = `${handle}.parentElement`;
    await page.until(
      `(() => { const i = ${frame}.querySelector("img"); return i.complete && i.naturalWidth > 0; })()`,
    );
    const shapes = await page.eval<number[]>(`(() => {
      const f = ${frame}, i = f.querySelector("img"), b = f.getBoundingClientRect();
      return [b.width / b.height, i.naturalWidth / i.naturalHeight];
    })()`);
    expect(shapes[0]).toBeCloseTo(shapes[1] ?? 0, 1);

    // The handle follows the pointer, in steps, until it's let go.
    const at = await centre(page, handle);
    await page.mouse("move", at.x, at.y);
    await page.mouse("down", at.x, at.y);
    for (const dx of [20, 40, 60]) await page.mouse("move", at.x + dx, at.y);
    await page.mouse("up", at.x + 60, at.y);
    expect(await value()).toBeGreaterThan(55);
    const dragged = await value();

    // Let go somewhere the last move didn't reach: drawn there before anything else runs (#930).
    await page.mouse("move", at.x + 60, at.y);
    await page.mouse("down", at.x + 60, at.y);
    const released = await page.eval<number>(`(async () => {
      const h = ${handle}, frame = h.parentElement.getBoundingClientRect();
      const x = frame.left + frame.width / 4, pointerId = 1;
      h.parentElement.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId, clientX: x }));
      await null;
      return Number(h.getAttribute("aria-valuenow"));
    })()`);
    await page.mouse("up", at.x + 60, at.y);
    expect(released).toBe(25);
    await page.eval(`${handle}.focus()`);
    await keydown(page, handle, `{ key: "End" }`);
    for (const x of [at.x + 60, at.x]) await page.mouse("move", x, at.y);
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x + 60, at.y);
    await page.mouse("up", at.x + 60, at.y);
    await page.until(`Number(${handle}.getAttribute("aria-valuenow")) === ${dragged}`);

    // The arrows move it 2%, Shift 10%, End to the far side.
    await page.eval(`${handle}.focus()`);
    await keydown(page, handle, `{ key: "ArrowLeft" }`);
    expect(await value()).toBe(dragged - 2);
    await keydown(page, handle, `{ key: "ArrowLeft", shiftKey: true }`);
    expect(await value()).toBe(dragged - 12);
    await keydown(page, handle, `{ key: "End" }`);
    expect(await value()).toBe(100);

    // Another change, another picture to compare, from the middle.
    await page.eval(`${row(1)}.querySelector("button").click()`);
    await page.until(`${row(1)}.querySelector('[role="slider"]')`);
    expect(
      await page.eval<string>(
        `${row(1)}.querySelector('[role="slider"]').getAttribute("aria-valuenow")`,
      ),
    ).toBe("50");
  }, 30_000);
});
