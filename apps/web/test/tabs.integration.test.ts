import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/**
 * The side panel's tabs and the dock's one thing (#663), in the pinned
 * headless Chrome on the in-page fake server (`?fake`): each of the five
 * opens in both places, one place at a time; all of it from the keyboard;
 * the tabs kept over a reload; and below 1024 px no dock. With
 * MOCKINGBIRD_SHOTS set to a folder, it saves the picker, the dock's menu and
 * a tab moved to the dock and back.
 */

const TABS = `[...document.querySelectorAll('#side-tabs [role="tab"]')].map((t) => t.textContent.trim())`;
const PICKED = `document.querySelector('#side-tabs [role="tab"][aria-selected="true"]')?.textContent.trim()`;
const DOCKED = `document.querySelector("#dock-menu")?.textContent.trim()`;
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

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("tabs in the side panel and the dock", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: ReturnType<typeof Bun.serve>;
  const shots = process.env.MOCKINGBIRD_SHOTS;
  const shot = async (page: Page, name: string) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await page.shot(join(shots, name));
  };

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
  /**
   * The dock opened with Cmd+J if it's shut, and its menu walked from the keyboard to `name`.
   * New side chat makes a chat (#664), which the dock then shows as Side chat.
   */
  const dockMenu = async (page: Page, name: string) => {
    const shows = name === "New side chat" ? "Side chat" : name;
    if (!(await page.eval<boolean>(`!!document.querySelector("#dock-menu")`))) {
      await press(page, mod("j"));
      await page.until(`document.querySelector("#dock-menu")`);
    }
    await page.eval(`document.querySelector("#dock-menu").focus()`);
    await press(page, `{ key: "Enter" }`);
    await page.until(`document.activeElement?.getAttribute("role") === "menuitem"`);
    for (let i = 0; i < 8; i++) {
      if (await page.eval<boolean>(`document.activeElement.textContent.trim() === "${name}"`))
        break;
      await press(page, `{ key: "ArrowDown" }`);
    }
    await press(page, `{ key: "Enter" }`);
    await page.until(`${DOCKED} === "${shows}"`);
  };

  test("one place: Colour opened in the side panel, then in the dock, leaves the side panel, and back", async () => {
    const page = await open();
    expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Review"]);
    // + and C open Colour in the side panel.
    await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
    await page.until(`document.querySelector("[data-picker]")`);
    await shot(page, "tabs-picker.png");
    await press(page, `{ key: "c" }`);
    await page.until(`${PICKED} === "Colour"`);
    expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Review", "Colour"]);
    await shot(page, "tabs-colour-side.png");

    // Cmd+J opens the dock on Colour, its default: it leaves the side panel.
    await press(page, mod("j"));
    await page.until(`${DOCKED} === "Colour"`);
    expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Review"]);
    expect(
      await page.eval<number>(
        `document.querySelectorAll("#dock-panel [aria-label='Clips']").length + document.querySelectorAll("#review-panel [aria-label='Clips']").length`,
      ),
    ).toBe(1);
    await shot(page, "tabs-colour-dock.png");

    // Opened in the side panel again, it leaves the dock, which shuts.
    await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
    await press(page, `{ key: "c" }`);
    await page.until(`${PICKED} === "Colour"`);
    await page.until(`document.querySelector("#dock").dataset.open === "false"`);

    // Each of the five in the dock, and each out of the side panel while it's there.
    for (const name of ["Video", "Colour", "Review", "New side chat", "Library"]) {
      await dockMenu(page, name);
      expect(await page.eval<string[]>(TABS)).not.toContain(name);
    }
    // The dock's menu, open.
    await page.eval(`document.querySelector("#dock-menu").focus()`);
    await press(page, `{ key: "Enter" }`);
    await page.until(`document.querySelector('[role="menuitem"]')`);
    await shot(page, "tabs-dock-menu.png");
    await press(page, `{ key: "Escape" }`);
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
    for (const key of ["l", "v", "r", "c"]) {
      await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
      await press(page, `{ key: "${key}" }`);
    }
    expect(await page.eval<string[]>(TABS)).toEqual([
      "Video",
      "Review",
      "Side chat",
      "Library",
      "Colour",
    ]);
    expect(await page.eval<number>(clips)).toBe(before);
    // Alt+4 is the fourth tab.
    await alt(page, 4);
    await page.until(`${PICKED} === "Library"`);

    // Closing every tab from its own button leaves the keyboard on the next, then the picker.
    for (let left = 5; left > 0; left--) {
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
    await dockMenu(page, "Review");
    await page.until(`${PICKED} === "Library"`);
    await Bun.sleep(500); // the settings save a moment after the last change
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    await page.until(`${DOCKED} === "Review"`);
    // The dock opened on Colour, and Review in its place sent Colour to the side panel.
    expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Library", "Colour"]);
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

  test("the dock's ✕ gives its thing back as the picked tab; a hidden tab does nothing", async () => {
    const page = await open();
    const clips = `document.querySelectorAll('[data-row="Clips"] [data-bar]').length`;
    const before = await page.eval<number>(clips);
    // Video in the dock, then shut from its ✕: Video is back, picked, with the player.
    await dockMenu(page, "Video");
    expect(await page.eval<string[]>(TABS)).toEqual(["Review", "Colour"]);
    await page.eval(`document.querySelector('#dock button[aria-label="Close the dock"]').click()`);
    await page.until(`document.querySelector("#dock").dataset.open === "false"`);
    await page.until(`${PICKED} === "Video"`);
    expect(await page.eval<string[]>(TABS)).toEqual(["Review", "Colour", "Video"]);
    expect(
      await page.eval<number>(`document.querySelector("#review-panel video").offsetWidth`),
    ).toBeGreaterThan(0);

    // Colour open but not picked isn't drawn, so it can't drive the player's picture.
    const colour = `document.querySelectorAll("#review-panel [aria-label='Clips']").length`;
    expect(await page.eval<number>(colour)).toBe(0);
    await alt(page, 2);
    await page.until(`${PICKED} === "Colour"`);
    await page.until(`${colour} === 1`);

    // With Review picked, the hidden timeline's S splits nothing and Space plays nothing,
    // with the player a few seconds into a clip, where S on screen would split it.
    await alt(page, 3);
    await page.until(`${PICKED} === "Video"`);
    const row = await page.eval<{ x: number; y: number; w: number; h: number }>(
      `(() => { const r = document.querySelector('[data-row="Clips"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
    );
    await page.mouse("down", row.x + row.w * 0.03, row.y + row.h / 2);
    await page.mouse("up", row.x + row.w * 0.03, row.y + row.h / 2);
    await alt(page, 1);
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

  test("a side chat docked in one project leaves another's dock working", async () => {
    // t2 is in the first project, t4 in the second.
    const go = async (page: Page, thread: string) => {
      await page.eval(`location.hash = "#${thread}"`);
      await page.until(`document.querySelector('[data-row="Clips"], [data-picker], #side-tabs')`);
    };
    const shut = `document.querySelector("#dock").dataset.open === "false"`;
    // With the dock left open on the chat, then shut on it.
    for (const close of [false, true]) {
      const page = await open();
      await dockMenu(page, "New side chat");
      if (close) {
        await press(page, mod("j"));
        await page.until(shut);
      }
      await go(page, "t4");
      await page.until(`${shut} && !${TABS}.includes("Side chat")`);
      // A tab opened after the chat came back, to show the chat keeps its place before it.
      await page.eval(`document.querySelector('[aria-label="Open a tab"]').click()`);
      await press(page, `{ key: "l" }`);
      await page.until(`${PICKED} === "Library"`);
      await press(page, mod("j"));
      await page.until(`${DOCKED} === "Colour"`);
      await go(page, "t2");
      await page.until(`${TABS}.includes("Side chat")`);
      expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Review", "Side chat", "Library"]);
    }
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
