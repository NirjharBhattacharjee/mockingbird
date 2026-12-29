import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { allText, type launch, type Page } from "./browser.ts";
import {
  BAR,
  bar,
  fill,
  history,
  PANEL,
  panelText,
  pick,
  press,
  q,
  rows,
  saved,
  versions,
} from "./hand-page.ts";
import { servePage } from "./serve.ts";

/**
 * What the workspace's QA pass left on the timeline (#569), in the pinned
 * headless Chrome on the in-page fake server (`?fake`). Stepping a frame is
 * in keys.integration.test.ts.
 */

type Box = { left: number; right: number; top: number; bottom: number };
const box = (page: Page, el: string) =>
  page.eval<Box>(`(() => {
    const r = ${el}.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  })()`);
const SCROLLER = q("[data-zoom]");

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the timeline after its QA pass", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async (hash: string) => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.until(q('[data-row="Clips"] button'));
    return page;
  };

  test("a narrow clip's handles stay inside it and apart", async () => {
    const page = await open("#t2");
    await rows(page);
    const start = await versions(page);
    // "The laugh" cut to a second of a 89 s video: a sliver of the strip.
    await pick(page, "Clips", "The laugh");
    await fill(page, "Ends at", "81");
    await saved(page, start);
    await page.until(`${PANEL}.querySelectorAll("[data-handle]").length === 2`);
    const clip = await box(page, bar("Clips", "The laugh"));
    expect(clip.right - clip.left).toBeLessThan(20);
    const [a, b] = [
      await box(page, q('[data-handle="start"]')),
      await box(page, q('[data-handle="end"]')),
    ];
    expect(a.left).toBeGreaterThanOrEqual(clip.left - 0.5);
    expect(b.right).toBeLessThanOrEqual(clip.right + 0.5);
    expect(a.right).toBeLessThanOrEqual(b.left + 0.5);
    // A click just beside it, on either side, is on the clip there, not on a handle.
    const y = (clip.top + clip.bottom) / 2;
    const at = (x: number) =>
      page.eval<string>(
        `document.elementFromPoint(${x}, ${y})?.closest("[data-bar]")?.title ?? ""`,
      );
    expect(await at(clip.left - 3)).toBe("Why Lisbon");
    expect(await at(clip.right + 3)).toBe("Moving here");
    // Its middle is still the clip's, to move the player there.
    expect(await at((clip.left + clip.right) / 2)).toBe("The laugh");
  }, 30_000);

  test("zoomed in, the view turns a page as the playing playhead reaches its edge", async () => {
    const page = await open("#t2");
    await page.until(`${PANEL}.querySelector("video")`);
    // The fake's renders are two seconds long: the player's clock and play state are the test's.
    await page.eval(
      `window.t = 1; window.paused = true;
       Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
         get() { return window.t; }, set(v) { window.t = v; },
       });
       Object.defineProperty(HTMLMediaElement.prototype, "paused", { get() { return window.paused; } });
       0;`,
    );
    const zoom = await box(page, SCROLLER);
    await page.eval(
      `${SCROLLER}.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -300, clientX: ${zoom.left + 1}, bubbles: true, cancelable: true }))`,
    );
    await page.until(`Number(${SCROLLER}.dataset.zoom) > 10`);
    await page.eval(`Object.assign(${SCROLLER}, { scrollLeft: 0 }).scrollLeft`);
    // Where the view's right edge is, in seconds of the 96 s video.
    const edge = () =>
      page.eval<number>(`(() => {
        const el = ${SCROLLER};
        const row = ${q('[data-row="Clips"]')}.getBoundingClientRect();
        return ((el.getBoundingClientRect().right - row.left) / row.width) * 96;
      })()`);
    const playhead = q("[data-playhead]");
    const shown = async () => {
      const [h, v] = [await box(page, playhead), await box(page, SCROLLER)];
      return h.left >= v.left && h.right <= v.right;
    };
    await page.eval(
      `window.paused = false; ${PANEL}.querySelector("video").dispatchEvent(new Event("play")); 0`,
    );
    const end = await edge();
    expect(end).toBeLessThan(20);
    await page.eval(`window.t = ${end + 0.5}`);
    await page.until(`${SCROLLER}.scrollLeft > 0`);
    expect(await shown()).toBe(true);

    // Scrolled away by hand while it plays, the view stays where the person put it.
    await page.eval(`Object.assign(${SCROLLER}, { scrollLeft: 0 }).scrollLeft`);
    await page.eval(`window.t = ${end + 2}`);
    await Bun.sleep(200);
    expect(await page.eval<number>(`${SCROLLER}.scrollLeft`)).toBe(0);
    await page.eval(`window.paused = true`);
  }, 30_000);

  test("over a render older than the timeline, nothing in the picture can be selected", async () => {
    const page = await open("#t2");
    await page.until(q("[data-picture]"));
    await page.eval(`window.holdFake = true`);
    await rows(page);
    const start = await versions(page);
    await pick(page, "Text", "Ana Duarte");
    await fill(page, "Words", "Ana Duarte, architect");
    await saved(page, start);
    // The preview shown is of the edit before while the new one is made: its marks would be the new one's.
    await page.until(BAR);
    expect(await page.eval<boolean>(`!!${q("[data-picture]")}`)).toBe(false);
    await page.eval(`delete window.holdFake`);
    await page.until(`!${BAR}`);
    await page.until(q("[data-picture]"));
  }, 30_000);

  test("a draft that fails leaves the marks over the render before", async () => {
    const page = await open("#t2");
    await page.until(q("[data-picture]"));
    await page.eval(`window.failFake = true`);
    await rows(page);
    const start = await versions(page);
    await pick(page, "Text", "Ana Duarte");
    await fill(page, "Words", "Ana Duarte, architect");
    await saved(page, start);
    await page.until(`${PANEL}.querySelector('[role="alert"]')`);
    // No newer render is coming, so the older one's marks are all there is to pick with.
    await page.until(q("[data-picture]"));
    await page.eval(`delete window.failFake`);
  }, 30_000);

  test("taking out the last clip says once that there's nothing to preview", async () => {
    const page = await open("#t4");
    await rows(page);
    const src = `${PANEL}.querySelector("video")?.src ?? ""`;
    for (const name of ["Cold open", "Intro"]) {
      const start = await versions(page);
      const before = await page.eval<string>(src);
      await pick(page, "Clips", name);
      await press(page, "Delete");
      await saved(page, start);
      // The first takes out one clip of two, and its preview is made.
      if (name === "Cold open") {
        await page.until(`(${src}) && (${src}) !== ${JSON.stringify(before)} && !${BAR}`);
        await page.until(`${PANEL}.querySelector("video").readyState >= 2`);
        await page.eval(`${PANEL}.querySelector("video").setAttribute("loop", "")`);
        // Chrome plays nothing with a sound before a real click.
        const play = await box(page, `document.querySelector('button[aria-label="Play"]')`);
        const [x, y] = [(play.left + play.right) / 2, (play.top + play.bottom) / 2];
        await page.mouse("down", x, y);
        await page.mouse("up", x, y);
        await page.until(`document.querySelector('button[aria-label="Pause"]')`);
      }
    }
    const said = "This video has no clips yet, so there's nothing to preview.";
    await page.until(`(${allText(PANEL)}).includes(${JSON.stringify(said)})`);
    // A draft would fail and say it again; none is made.
    await Bun.sleep(1500);
    expect((await panelText(page)).split(said).length - 1).toBe(1);
    expect(await page.eval<number>(`${PANEL}.querySelectorAll('[role="alert"]').length`)).toBe(0);

    // It was playing when its last clip went. With the clip back it's stopped, and counts as stopped.
    const start = await versions(page);
    await history(page);
    // The two deletions are one row, which opens to the first of them.
    const row = `document.querySelector('#review-panel [aria-label="History"] > li')`;
    await page.until(row);
    await page.eval(`${row}.querySelector("button").click()`);
    await page.click("Go back to this", '#review-panel [aria-label="Earlier saves"] button');
    await page.click("Go back", '[role="dialog"] button');
    await saved(page, start);
    await page.until(`${bar("Clips", "Intro")} && ${PANEL}.querySelector("video")?.paused`);
    const play = `document.querySelector('[data-row="Clips"]').closest("[data-zoom]").querySelector("button[aria-label]")`;
    expect(await page.eval<string>(`${play}.ariaLabel`)).toBe("Play");
  }, 30_000);
});
