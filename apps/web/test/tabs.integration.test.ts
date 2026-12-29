import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dockShows, type launch, type Page } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The side panel's tabs (#663), in the pinned headless Chrome on the in-page
 * fake server (`?fake`): Colour is one of them only below 1024 px, where
 * there's no dock; all of it from the keyboard; and the tabs, and the dock's,
 * kept over a reload. With MOCKINGBIRD_SHOTS set to a folder, it saves the
 * picker at both widths.
 */

const TABS = `[...document.querySelectorAll('#side-tabs [role="tab"]')].map((t) => t.textContent.trim())`;
const PICKED = `document.querySelector('#side-tabs [role="tab"][aria-selected="true"]')?.textContent.trim()`;
const DOCKED = `document.querySelector('#dock [role="tab"][aria-selected="true"]')?.dataset.view`;
/** A key pressed wherever the keyboard is, as a person would. */
const press = (page: Page, init: string) =>
  page.eval(
    `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...${init} }))`,
  );
const alt = (page: Page, n: number) =>
  press(page, `{ altKey: true, key: "${n}", code: "Digit${n}" }`);
/**
 * Alt+n pressed once, once the side panel has its tabs and the window is wide enough for its keys.
 * On failure the error says what the page looked like, since a Windows runner failed here once
 * (#750, #776) and a press repeated for ten seconds didn't get past it.
 */
const altOnce = async (page: Page, n: number, name: string) => {
  const state = `JSON.stringify({
    active: document.activeElement?.outerHTML.slice(0, 120),
    overlays: document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]').length,
    wide: matchMedia("(min-width: 64rem)").matches, width: innerWidth,
    tabs: ${TABS}, picked: ${PICKED},
    prefs: (localStorage.getItem("mockingbird:prefs") ?? "none").slice(0, 300) })`;
  try {
    await page.until(`matchMedia("(min-width: 64rem)").matches && ${TABS}.length >= ${n}`);
    await alt(page, n);
    await page.until(`${PICKED} === ${JSON.stringify(name)}`);
  } catch (e) {
    throw new Error(`Alt+${n} never picked ${name}: ${await page.eval<string>(state)}`, {
      cause: e,
    });
  }
};
const mod = (letter: string) =>
  `{ key: "${letter}", ...(/Mac/.test(navigator.userAgent) ? { metaKey: true } : { ctrlKey: true }) }`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the side panel's tabs", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  const shots = process.env.MOCKINGBIRD_SHOTS;
  const shot = async (page: Page, name: string) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await page.shot(join(shots, name));
  };

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  // The page before is closed, so a save it still has pending can't write over the next one's.
  let last: Page | undefined;
  const open = async (size = { width: 1440, height: 900 }) => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view(size);
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    // Nothing kept from the test before: the pages share one browser's storage.
    await page.eval("localStorage.clear(); window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    await page.until(`document.querySelector('[data-row="Clips"]')`);
    return page;
  };
  test("Colour is in the side panel's picker only below 1024 px, where there's no dock", async () => {
    const offered = `[...document.querySelectorAll("[data-picker] > button")].map((b) => b.firstElementChild.nextSibling.textContent)`;
    const plus = `document.querySelector('[aria-label="Open a tab"]').click()`;
    const wide = await open();
    await wide.eval(plus);
    await wide.until(`document.activeElement?.closest("[data-picker]")`);
    expect(await wide.eval<string[]>(offered)).toEqual(["Video", "Review", "Side chat", "Library"]);
    await shot(wide, "tabs-picker.png");
    // Its key does nothing there.
    await press(wide, `{ key: "c" }`);
    expect(await wide.eval<string[]>(TABS)).toEqual(["Video", "Review"]);
    expect(await wide.eval<boolean>(`!!document.querySelector("[data-picker]")`)).toBe(true);

    const narrow = await open({ width: 900, height: 800 });
    await narrow.click("Tabs", "header button");
    await narrow.eval(plus);
    await narrow.until(`document.activeElement?.closest("[data-picker]")`);
    expect(await narrow.eval<string[]>(offered)).toContain("Colour");
    await shot(narrow, "tabs-picker-narrow.png");
    await press(narrow, `{ key: "c" }`);
    await narrow.until(`${PICKED} === "Colour"`);
    await narrow.until(`document.querySelector("#review-panel [aria-label='Clips']")`);
  }, 60_000);

  test("from the keyboard: the picker's keys, Escape, Alt+digits and closing the last tab", async () => {
    const page = await open();
    // Alt+2 picks Review, Alt+1 Video; Alt+9 has no tab and does nothing.
    await altOnce(page, 2, "Review");
    await alt(page, 1);
    await page.until(`${PICKED} === "Video"`);
    await alt(page, 9);
    expect(await page.eval<string>(PICKED)).toBe("Video");

    // The picker takes the keyboard; Escape goes back to the tab that was picked.
    await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
    await page.until(`document.activeElement?.closest("[data-picker]")`);
    await press(page, `{ key: "Escape" }`);
    await page.until(`${PICKED} === "Video"`);
    // The picker gone, the keyboard is on the tab picked, not dropped on the page.
    await page.until(`document.activeElement?.getAttribute("role") === "tab"`);

    // S opens the side chat and splits nothing, though the timeline is on screen.
    const clips = `document.querySelectorAll('[data-row="Clips"] [data-bar]').length`;
    const before = await page.eval<number>(clips);
    await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
    await press(page, `{ key: "s" }`);
    await page.until(`${PICKED} === "Side chat"`);
    await page.until(`document.querySelector("#review-panel #side-message")`);
    for (const key of ["l", "v", "r"]) {
      await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
      await press(page, `{ key: "${key}" }`);
    }
    expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Review", "Side chat", "Library"]);
    expect(await page.eval<number>(clips)).toBe(before);
    // Alt+4 is the fourth tab.
    await alt(page, 4);
    await page.until(`${PICKED} === "Library"`);

    // Closing every tab from its own button leaves the keyboard on the next, then the picker.
    for (let left = 4; left > 0; left--) {
      await page.eval(
        `document.querySelector('#side-tabs [role="tab"][aria-selected="true"]').nextElementSibling.click()`,
      );
      await page.until(
        `document.querySelectorAll('#side-tabs [role="tab"]').length === ${left - 1}`,
      );
      if (left > 1) await page.until(`document.activeElement?.getAttribute("role") === "tab"`);
    }
    await page.until(`document.querySelector("[data-picker]")`);
    await page.until(`document.activeElement?.closest("[data-picker]")`);
    // Escape with no tab to go back to keeps the picker.
    await press(page, `{ key: "Escape" }`);
    expect(await page.eval<boolean>(`!!document.querySelector("[data-picker]")`)).toBe(true);
    await press(page, `{ key: "v" }`);
    await page.until(`${PICKED} === "Video"`);
  }, 60_000);

  test("the tabs and the dock are kept over a reload, and fill the window takes the conversation's place", async () => {
    const page = await open();
    await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
    await press(page, `{ key: "l" }`);
    await page.until(`${PICKED} === "Library"`);
    // A grading page brings up the player, so Library is picked again after it.
    await dockShows(page, "Wheels");
    await page.until(`${PICKED} === "Video"`);
    await altOnce(page, 3, "Library");
    await Bun.sleep(500); // the settings save a moment after the last change
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    await page.until(`${DOCKED} === "wheels"`);
    expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Review", "Library"]);
    expect(await page.eval<string>(PICKED)).toBe("Library");

    const conversation = `document.querySelector("#message").offsetWidth`;
    expect(await page.eval<number>(conversation)).toBeGreaterThan(0);
    await page.eval(`document.querySelector('button[aria-label="Fill the window"]').click()`);
    await page.until(`${conversation} === 0`);
    // The three icons have names and tooltips, and no words.
    const icons = await page.eval<string[][]>(
      `["Fill the window", "Dock", "Side panel"].map((n) => { const b = document.querySelector('button[aria-label="' + n + '"]'); return [b.title, b.innerText.trim()]; })`,
    );
    expect(icons.map(([title]) => !!title)).toEqual([true, true, true]);
    expect(icons.map(([, words]) => words)).toEqual(["", "", ""]);
    await shot(page, "tabs-fill.png");
    await page.eval(`document.querySelector('button[aria-label="Side panel"]').click()`);
    await page.until(`${conversation} > 0`);
    expect(await page.eval<boolean>(`!document.querySelector("#review-panel").offsetWidth`)).toBe(
      true,
    );
  }, 60_000);

  test("the dock's ✕ shuts it and leaves the side panel alone, and it opens again on its tab", async () => {
    const page = await open();
    await dockShows(page, "Curves");
    await alt(page, 2);
    await page.until(`${PICKED} === "Review"`);
    await page.eval(`document.querySelector('#dock button[aria-label="Close the dock"]').click()`);
    await page.until(`document.querySelector("#dock").dataset.open === "false"`);
    expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Review"]);
    expect(await page.eval<string>(PICKED)).toBe("Review");
    await press(page, mod("j"));
    await page.until(`document.querySelector("#dock").dataset.open === "true"`);
    await page.until(`${DOCKED} === "curves"`);
    expect(await page.eval<string>(PICKED)).toBe("Review");
  }, 60_000);

  // Below 1024 px, where the timeline is under the player and so can be hidden with it.
  test("a hidden tab does nothing", async () => {
    const page = await open({ width: 900, height: 800 });
    const clips = `document.querySelectorAll('[data-row="Clips"] [data-bar]').length`;
    await page.click("Tabs", "header button");
    await page.until(`document.querySelector('[data-row="Clips"]').offsetWidth > 0`);
    const before = await page.eval<number>(clips);
    // A few seconds into a clip, where S on screen would split it.
    await page.eval(`document.querySelector('[data-row="Clips"]').scrollIntoView()`);
    const row = await page.eval<{ x: number; y: number; w: number; h: number }>(
      `(() => { const r = document.querySelector('[data-row="Clips"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
    );
    await page.mouse("down", row.x + row.w * 0.03, row.y + row.h / 2);
    await page.mouse("up", row.x + row.w * 0.03, row.y + row.h / 2);
    await page.click("Review", '#side-tabs [role="tab"]');
    await page.until(`${PICKED} === "Review"`);
    await page.eval("document.activeElement?.blur()");
    await press(page, `{ key: "s" }`);
    await press(page, `{ key: " " }`);
    await Bun.sleep(300);
    expect(await page.eval<number>(clips)).toBe(before);
    expect(await page.eval<boolean>(`document.querySelector("#review-panel video").paused`)).toBe(
      true,
    );
  }, 60_000);

  test("Home and End on the tab switch go to the first and last tab", async () => {
    const page = await open();
    await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
    await press(page, `{ key: "l" }`);
    await page.until(`${PICKED} === "Library"`);
    await alt(page, 2);
    await page.until(`${PICKED} === "Review"`);
    await page.eval(`document.querySelector('#side-tabs [aria-selected="true"]').focus()`);
    await press(page, `{ key: "End" }`);
    await page.until(`${PICKED} === "Library"`);
    await page.until(`document.activeElement?.textContent.trim() === "Library"`);
    await press(page, `{ key: "Home" }`);
    await page.until(`${PICKED} === "Video"`);
    await page.until(`document.activeElement?.textContent.trim() === "Video"`);
    // They work from a tab's Close button too.
    await page.eval(`document.querySelector('#side-tabs [aria-label="Close Video"]').focus()`);
    await press(page, `{ key: "ArrowRight" }`);
    await page.until(`${PICKED} === "Review"`);
    await page.until(`document.activeElement?.textContent.trim() === "Review"`);
    // With the picker up nothing is picked: the arrows start from the focused tab.
    await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
    await page.until(`document.querySelector("[data-picker]")`);
    await page.eval(`document.querySelector('#side-tabs [role="tab"]').focus()`);
    await press(page, `{ key: "ArrowRight" }`);
    await page.until(`${PICKED} === "Review"`);
  }, 30_000);

  test("below 1024 px there's no dock, and the switch is Conversation and Tabs", async () => {
    const page = await open({ width: 900, height: 800 });
    expect(await page.eval<boolean>(`!document.querySelector("#dock")`)).toBe(true);
    const names = await page.eval<string[]>(
      `[...document.querySelectorAll("header fieldset button")].map((b) => b.textContent)`,
    );
    expect(names).toEqual(["Conversation", "Tabs"]);
    await page.click("Tabs", "header button");
    await page.until(`document.querySelector("#review-panel").offsetWidth > 0`);
    expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Review"]);
    await shot(page, "tabs-narrow.png");
  }, 30_000);
});
