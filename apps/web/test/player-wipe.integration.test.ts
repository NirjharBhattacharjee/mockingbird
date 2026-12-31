import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page } from "./browser.ts";
import { servePage, shot } from "./serve.ts";

/**
 * Before and after on the player: on a grading page, a button in the player's bar shows the frame
 * as shot and the graded one either side of a line, which is dragged across. In the pinned headless
 * Chrome on the in-page fake server.
 */

const VIDEO = `document.querySelector("#review-panel video")`;
const BUTTON = `document.querySelector('#review-panel [aria-label="Before and after"]')`;
const WIPE = `document.querySelector("#review-panel [data-wipe]")`;
const LINE = `${WIPE}?.querySelector('[role="slider"]')`;
const GRADED = `document.querySelector('#review-panel img[data-graded="after"]')`;
/** How much of the picture is as shot, in percent: what each side shows, and what the line says. */
const sides = (page: Page) =>
  page.eval<{ before: string; after: string; says: string }>(`(() => {
    const cut = (k) => ${WIPE}.querySelector('img[data-graded="' + k + '"]').closest("[style*=clip-path]").style.clipPath;
    return { before: cut("before"), after: cut("after"), says: ${LINE}.getAttribute("aria-valuetext") };
  })()`);
const half = (at: number) => ({
  before: `inset(0px ${100 - at}% 0px 0px)`,
  after: `inset(0px 0px 0px ${at}%)`,
  says: `${at}% before`,
});
const rect = (page: Page, el: string) =>
  page.eval<{ x: number; y: number; w: number; h: number }>(
    `(() => { const r = ${el}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
  );
/** A click with the mouse, in the middle of `el`. */
const click = async (page: Page, el: string, at = 0.5) => {
  const r = await rect(page, el);
  await page.mouse("move", r.x + r.w * at, r.y + r.h / 2);
  await page.mouse("down", r.x + r.w * at, r.y + r.h / 2);
  await page.mouse("up", r.x + r.w * at, r.y + r.h / 2);
};
const key = (page: Page, el: string, k: string, more = "") =>
  page.eval(
    `${el}.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true, ${more} }))`,
  );

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("before and after on the player", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(() => close?.());

  /** A thread with the dock on Colour and a look on its first clip, not saved. */
  const open = async (at = "#t2", width = 1440, before?: string) => {
    const page = await chrome.open("about:blank");
    await page.view({ width, height: 900, dark: true });
    if (before) await page.first(before);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${at}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await dockShows(page, "Colour");
    await page.until(GRADED);
    await page.eval(`window.plain = ${GRADED}.src`);
    await page.click("Warm film", "#dock-panel button");
    await page.until(`${GRADED}?.src !== window.plain`);
    return page;
  };

  test("the button is there while grading, and nothing in the bar moves for it", async () => {
    const page = await open();
    await page.until(`${VIDEO}.readyState >= 2 && ${BUTTON}`);
    const bar = `[...document.querySelectorAll("[data-controls] > div:last-child > *")].filter((e) => e.ariaLabel !== "Before and after").map((e) => Math.round(e.getBoundingClientRect().x))`;
    const grading = await page.eval<number[]>(bar);
    await dockShows(page, "Timeline");
    await page.until(`!${BUTTON}`);
    expect(await page.eval<number[]>(bar)).toEqual(grading);
    expect(grading.length).toBeGreaterThan(5);
    await page.close();
  }, 30_000);

  test("the line is dragged across, and stays where it was let go", async () => {
    const page = await open();
    await page.until(`${VIDEO}.readyState >= 2`);
    await click(page, BUTTON);
    await page.until(LINE);
    expect(await page.eval<string>(`${BUTTON}.ariaPressed`)).toBe("true");
    expect(await sides(page)).toEqual(half(50));
    // As shot on the left and graded on the right, each named, over all of the picture.
    expect(await page.eval<string>(`${WIPE}.innerText`)).toMatch(/^As shot\s+Graded · 0:00\.0$/);
    const all = await rect(page, VIDEO);
    for (const k of ["before", "after"]) {
      const r = await rect(page, `${WIPE}.querySelector('img[data-graded="${k}"]')`);
      for (const at of ["x", "y", "w", "h"] as const)
        expect(Math.abs(r[at] - all[at])).toBeLessThan(1);
    }
    expect(
      await page.eval<boolean>(
        `${WIPE}.querySelector('img[data-graded="before"]').src !== ${GRADED}.src`,
      ),
    ).toBe(true);
    await shot(page, "player-wipe");

    await page.eval(
      `window.played = 0; ${VIDEO}.loop = true; ${VIDEO}.addEventListener("play", () => window.played++); 0`,
    );
    const y = all.y + all.h / 3;
    await page.mouse("move", all.x + all.w / 2, y);
    await page.mouse("down", all.x + all.w / 2, y);
    await page.mouse("move", all.x + all.w * 0.4, y);
    await page.mouse("move", all.x + all.w * 0.25, y);
    await page.mouse("up", all.x + all.w * 0.25, y);
    expect((await sides(page)).says).toBe("25% before");
    // The drag leaves the keyboard on the line.
    expect(await page.eval<boolean>(`document.activeElement === ${LINE}`)).toBe(true);
    // Past the edge, it stops there.
    await page.mouse("move", all.x + all.w / 4, y);
    await page.mouse("down", all.x + all.w / 4, y);
    await page.mouse("move", all.x - 60, y);
    await page.mouse("up", all.x - 60, y);
    expect(await sides(page)).toEqual(half(0));
    await key(page, LINE, "ArrowRight", "shiftKey: true");
    await key(page, LINE, "PageUp");
    expect(await sides(page)).toEqual(half(20));
    expect(await page.eval<number>("window.played")).toBe(0);

    // The line is a still's: a click on the picture beside it plays, and pausing brings it back.
    await click(page, VIDEO, 0.7);
    await page.until(`window.played === 1 && !${WIPE}`);
    expect(await page.eval<string>(`${BUTTON}.ariaPressed`)).toBe("false");
    await page.eval(`${VIDEO}.pause()`);
    await page.until(LINE);
    expect(await sides(page)).toEqual(half(20));

    // Pressed while it plays, the button stops the video to show the two.
    await click(page, VIDEO, 0.7);
    await page.until(`window.played === 2 && !${WIPE}`);
    await click(page, BUTTON);
    await page.until(LINE);
    expect(await page.eval<boolean>(`${VIDEO}.paused`)).toBe(true);
    // And pressed again, the graded picture is whole.
    await click(page, BUTTON);
    await page.until(`!${WIPE} && ${GRADED}`);
    expect(await page.eval<string>(`${BUTTON}.ariaPressed`)).toBe("false");
    await page.close();
  }, 60_000);

  test("the line's keys move the line alone, and holding \\ shows it all as shot", async () => {
    const page = await open();
    await page.until(`${VIDEO}.readyState >= 2`);
    await page.eval(`${VIDEO}.currentTime = 1`);
    await page.until(`document.querySelector("[data-graded-at]")?.textContent === " · 0:01.0"`);
    await click(page, BUTTON);
    await page.until(LINE);
    for (const [k, at] of [
      ["ArrowLeft", 48],
      ["ArrowDown", 46],
      ["ArrowUp", 48],
      ["PageDown", 38],
      ["End", 100],
      ["Home", 0],
      ["ArrowRight", 2],
    ] as const) {
      await key(page, LINE, k);
      expect({ k, ...(await sides(page)) }).toEqual({ k, ...half(at) });
    }
    expect(await page.eval<number>(`${VIDEO}.currentTime`)).toBe(1);

    const hold = (type: string) =>
      page.eval(
        `document.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, key: "\\\\" }))`,
      );
    await hold("keydown");
    await page.until(
      `!${WIPE} && document.querySelector('#review-panel img[data-graded="before"]')`,
    );
    await hold("keyup");
    await page.until(LINE);
    expect(await sides(page)).toEqual(half(2));

    // The line goes while it plays and while it's all as shot. The keyboard goes to the video, whose
    // keys work on, and is back on the line when the line is.
    const on = "document.activeElement";
    await page.eval(`${VIDEO}.loop = true; ${VIDEO}.volume = 0.5; ${LINE}.focus()`);
    await key(page, on, " ");
    await page.until(`!${VIDEO}.paused && !${WIPE}`);
    await key(page, on, "ArrowUp");
    expect(await page.eval<number>(`${VIDEO}.volume`)).toBeCloseTo(0.55, 5);
    await key(page, on, " ");
    await page.until(`${VIDEO}.paused && ${LINE}`);
    await key(page, on, "ArrowRight");
    expect(await sides(page)).toEqual(half(4));
    await hold("keydown");
    await page.until(`!${WIPE}`);
    await hold("keyup");
    await page.until(LINE);
    await key(page, on, "ArrowRight");
    expect(await sides(page)).toEqual(half(6));
    // Taken elsewhere meanwhile, it stays there.
    await hold("keydown");
    await page.until(`!${WIPE}`);
    await page.eval(`${BUTTON}.focus()`);
    await hold("keyup");
    await page.until(LINE);
    expect(await page.eval<boolean>(`${on} === ${BUTTON}`)).toBe(true);
    // As it does with the video itself, once that's clicked.
    await page.eval(`${LINE}.focus()`);
    await key(page, on, " ");
    await page.until(`!${VIDEO}.paused && !${WIPE}`);
    await click(page, VIDEO, 0.8);
    await page.until(`${VIDEO}.paused && ${LINE}`);
    expect(await page.eval<boolean>(`${on} === ${VIDEO}`)).toBe(true);
    // The button keeps it from one clip to the next, with no still of the new one yet.
    await page.eval(
      `${BUTTON}.focus(); window.off = false; new MutationObserver(() => { window.off ||= ${BUTTON}.ariaDisabled === "true"; }).observe(${BUTTON}, { attributes: true }); document.querySelector('#dock-panel [aria-label^="Clip 2"]').click()`,
    );
    await page.until(`window.off && ${BUTTON}.ariaDisabled === "false" && ${LINE}`);
    expect(await page.eval<boolean>(`${on} === ${BUTTON}`)).toBe(true);
    await page.close();
  }, 30_000);

  test("a new grade puts both sides up together, once they have loaded", async () => {
    const page = await open();
    await click(page, BUTTON);
    await page.until(LINE);
    await page.eval(`(() => {
      window.halves = [];
      new MutationObserver(() => {
        const n = document.querySelectorAll("#review-panel [data-wipe] img").length;
        const loaded = [...document.querySelectorAll("#review-panel [data-wipe] img")].every((i) => i.complete && i.naturalWidth);
        window.halves.push(n === 2 && loaded);
      }).observe(document.querySelector("#review-panel [data-player]"), { subtree: true, childList: true, attributeFilter: ["src"] });
      window.was = ${GRADED}.src;
    })()`);
    await page.click("Faded", "#dock-panel button");
    await page.until(`${GRADED}?.src !== window.was`);
    expect(await page.eval<boolean[]>("[...new Set(window.halves)]")).toEqual([true]);
    await page.close();
  }, 30_000);

  test("it's there before anything is rendered too", async () => {
    const page = await open("&unrendered#t2");
    expect(await page.eval<boolean>(`!!${VIDEO}`)).toBe(false);
    await click(page, BUTTON);
    await page.until(LINE);
    await shot(page, "player-wipe-unrendered");
    // On one line with the buttons that render it.
    const [a, b] = await Promise.all([
      rect(page, BUTTON),
      rect(page, `document.querySelector("#review-panel [data-make]")`),
    ]);
    expect(Math.abs(a.y + a.h / 2 - (b.y + b.h / 2))).toBeLessThan(1);
    // The first render comes in under it, and it's all as it was.
    await page.eval(`${LINE}.focus()`);
    await key(page, LINE, "PageDown");
    await page.click("Render a preview", "#review-panel button");
    await page.until(`${VIDEO} && ${LINE}`);
    expect(await sides(page)).toEqual(half(40));
    expect(await page.eval<boolean>(`document.activeElement === ${LINE}`)).toBe(true);
    // The time in the label goes by the picture's width, not the player's: an upright one is narrow in it.
    const time = `getComputedStyle(${WIPE}.querySelector("[data-graded-at]")).display`;
    expect(await page.eval<string>(time)).toBe("inline");
    await page.eval(`${WIPE}.style.width = "142px"`);
    expect(await page.eval<string>(time)).toBe("none");
    await page.close();
  }, 30_000);

  test("in full screen it's still there, and an upright video keeps both names in the picture", async () => {
    const page = await open("&shape=9x16#t2");
    await page.until(`${VIDEO}.videoHeight > ${VIDEO}.videoWidth`);
    await click(page, BUTTON);
    await page.until(LINE);
    await shot(page, "player-wipe-upright");
    const names = await page.eval<{ in: boolean; wide: number }[]>(`(() => {
      const w = ${WIPE}.getBoundingClientRect();
      return [...${WIPE}.querySelectorAll("span")].filter((s) => /^(As shot|Graded)/.test(s.textContent)).map((s) => {
        const b = s.getBoundingClientRect();
        return { in: b.left >= w.left && b.right <= w.right && b.width < w.width / 2, wide: b.width };
      });
    })()`);
    expect(names.map((n) => n.in)).toEqual([true, true]);
    await click(page, `document.querySelector('[data-controls] [aria-label="Full screen"]')`);
    await page.until("document.fullscreenElement");
    expect(await page.eval<boolean>(`document.fullscreenElement.contains(${LINE})`)).toBe(true);
    await page.close();
  }, 30_000);

  test("the bar fits the narrowest side panel with the button in it, for a finger too", async () => {
    // A wide font, about as wide as the one Linux gives the page.
    const page = await open(
      "#t2",
      1024,
      `addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("--font-ui", 'Verdana, "DejaVu Sans", sans-serif'))`,
    );
    await page.until(`${VIDEO}.readyState >= 2`);
    const bar = () =>
      page.eval<{
        out: string[];
        seen: string[];
        panel: number;
        h: number;
        length: number;
      }>(`(() => {
        const r = document.querySelector("[data-controls]").getBoundingClientRect();
        const all = [...document.querySelectorAll("[data-controls] > div:last-child > *")].filter((e) => e.offsetParent);
        // The first and last buttons go past it so that their icons, not their edges, are in line with it.
        const out = all.filter((e) => { const b = e.getBoundingClientRect(); return b.left < r.left - 13 || b.right > r.right + 13; });
        // What's seen of the time: the length wraps under the line, out of sight, with no room for it.
        const time = document.querySelector("[data-controls] > div:last-child > span").getBoundingClientRect();
        const seen = [...document.querySelectorAll("[data-controls] > div:last-child > span > span")].filter((e) => { const b = e.getBoundingClientRect(); return b.bottom <= time.bottom + 1 && b.right <= time.right + 1; }).map((e) => e.textContent);
        return { out: out.map((e) => e.ariaLabel ?? e.innerText), seen, panel: Math.round(document.querySelector("#review-panel").getBoundingClientRect().width), h: Math.round(${BUTTON}.getBoundingClientRect().height), length: ${VIDEO}.duration };
      })()`);
    // The fake's clip is recorded as the page loads, for 2 s by the clock, and on a busy computer its
    // last frame comes early: the bar is to show the length it did get (#1419).
    const { length } = await bar();
    expect(length).toBeGreaterThan(1);
    expect(length).toBeLessThan(3);
    const short = ["0:00.0", `/ 0:0${(Math.round(length * 10) / 10).toFixed(1)}`];
    expect(await bar()).toEqual({ out: [], seen: short, panel: 360, h: 28, length });
    await shot(page, "player-wipe-narrow");
    // What a touch screen gets: its rules for a finger, in place of a pointer Chrome can't pretend to be.
    await page.eval(`(() => {
      const on = (rules) => {
        for (const r of rules) {
          if (r.media?.mediaText.includes("pointer: coarse")) r.media.mediaText = "all";
          if (r.cssRules) on(r.cssRules);
        }
      };
      for (const s of document.styleSheets) on(s.cssRules);
    })()`);
    expect(await bar()).toEqual({ out: [], seen: short, panel: 360, h: 40, length });
    await shot(page, "player-wipe-finger");
    // An hour long, at its slowest speed to write: the time is there, and the length makes way.
    await page.eval(`(() => {
      const v = ${VIDEO};
      Object.defineProperty(v, "duration", { value: 3725 });
      Object.defineProperty(v, "currentTime", { value: 3725 });
      v.playbackRate = 1.25;
      v.dispatchEvent(new Event("durationchange"));
    })()`);
    await page.until(`document.querySelector('[data-controls] select').value === "1.25"`);
    expect(await bar()).toEqual({
      out: [],
      seen: ["1:02:05.0"],
      panel: 360,
      h: 40,
      length: 3725,
    });
    await shot(page, "player-wipe-hour");
    await page.close();
  }, 30_000);
});
