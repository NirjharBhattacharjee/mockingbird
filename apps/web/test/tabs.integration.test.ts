import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dockShows, type launch, type Page, pickIn, showOnly, sideShows } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The side panel's tabs (#663), in the pinned headless Chrome on the in-page
 * fake server (`?fake`): Colour is one of them only below 1024 px, where
 * there's no dock; all of it from the keyboard; the tab, and the dock's, kept
 * over a reload; and Files opened from the list. With MOCKINGBIRD_SHOTS set to
 * a folder, it saves the row of tabs at each width.
 */

/** How many differ is the fake's own business. */
const COUNTED = expect.stringMatching(/^Changes \d+$/);
const TABS = `[...document.querySelectorAll('#side-tabs [role="tab"]')].map((t) => t.textContent.trim())`;
const PICKED = `document.querySelector('#side-tabs [role="tab"][aria-selected="true"]')?.firstChild.textContent`;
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
  test("four tabs, all of them in the row at 360 px, and one Tab stop", async () => {
    const page = await open();
    expect(await page.eval<string[]>(TABS)).toEqual(["Video", "Files", "Side chat", COUNTED]);
    // No way to close one or to open another.
    expect(
      await page.eval<number>(
        `document.querySelectorAll("#side-tabs button:not([role=tab])").length`,
      ),
    ).toBe(0);
    expect(
      await page.eval<number>(`document.querySelectorAll('#side-tabs [tabindex="0"]').length`),
    ).toBe(1);
    // Started with Video alone: the others are put on the page when they're first picked, and stay.
    const started = `[...document.querySelectorAll('#review-panel > [role="tabpanel"]')].filter((p) => p.childElementCount).map((p) => p.id)`;
    expect(await page.eval<string[]>(started)).toEqual(["side-video"]);
    await sideShows(page, "Files");
    await sideShows(page, "Video");
    expect(await page.eval<string[]>(started)).toEqual(["side-video", "side-library"]);

    for (const [width, font] of [
      [360, "system-ui"],
      // As wide as DejaVu Sans, which Linux may have for its own.
      [360, "Verdana"],
      [484, "Verdana"],
    ] as const) {
      await page.eval(`document.documentElement.style.setProperty("--font-ui", "${font}")`);
      await page.eval(
        `document.querySelector("#review-panel").parentElement.style.setProperty("--review", "${width}px")`,
      );
      await page.until(`document.querySelector("#review-panel").offsetWidth === ${width}`);
      const row = await page.eval<{ scrolls: number; over: number; under: boolean }>(`(() => {
        const tabs = document.querySelector("#side-tabs");
        const all = [...tabs.children].map((t) => t.getBoundingClientRect());
        const icon = tabs.nextElementSibling.getBoundingClientRect();
        return {
          scrolls: tabs.scrollWidth - tabs.clientWidth,
          over: Math.max(0, all.at(-1).right - icon.left),
          under: all.every((r, n) => !n || r.left >= all[n - 1].right),
        };
      })()`);
      expect(row).toEqual({ scrolls: 0, over: 0, under: true });
      await shot(page, `tabs-${width}-${font}.png`);
    }
  }, 60_000);

  test("Changes says how many there are, and no number when there are none", async () => {
    const page = await open();
    // The fake's t4 differs in nothing from its video.
    await page.eval(`location.hash = "t4"`);
    await page.until(`${TABS}.includes("Changes")`);
  }, 30_000);

  test("Alt+1 to 4 pick a tab, but not while typing, in a menu, or for a fifth", async () => {
    const page = await open();
    await altOnce(page, 2, "Files");
    await altOnce(page, 3, "Side chat");
    await altOnce(page, 4, "Changes");
    await alt(page, 5);
    expect(await page.eval<string>(PICKED)).toBe("Changes");
    await page.eval(`document.querySelector("#message").focus()`);
    await alt(page, 1);
    expect(await page.eval<string>(PICKED)).toBe("Changes");
    await page.eval("document.activeElement.blur()");
    await page.eval(
      `(() => { const b = document.querySelector('button[aria-label="More for Colour pass"]'); b.focus(); b.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" })); })()`,
    );
    await page.until(`document.querySelector('[role="menu"]')`);
    await alt(page, 1);
    expect(await page.eval<string>(PICKED)).toBe("Changes");
    await page.key("Escape");
    await page.until(`!document.querySelector('[role="menu"]')`);
    await page.eval("document.activeElement.blur()");
    await altOnce(page, 1, "Video");
    // The side panel hidden, it opens on the tab.
    await page.eval(`document.querySelector('button[aria-label="Side panel"]').click()`);
    await page.until(`!document.querySelector("#review-panel").offsetWidth`);
    await altOnce(page, 2, "Files");
    await page.until(`document.querySelector("#side-library").offsetWidth > 0`);
  }, 30_000);

  test("the arrows, Home and End go along the tabs and round, with the keyboard", async () => {
    const page = await open();
    const at = async (key: string, name: string) => {
      await press(page, `{ key: "${key}" }`);
      await page.until(`${PICKED} === "${name}"`);
      // At once, so a Tab pressed right after goes on from there.
      expect(await page.eval<string>("document.activeElement?.firstChild.textContent")).toBe(name);
    };
    await page.eval(`document.querySelector('#side-tabs [aria-selected="true"]').focus()`);
    await at("ArrowRight", "Files");
    await at("End", "Changes");
    await at("ArrowRight", "Video");
    await at("ArrowLeft", "Changes");
    await at("Home", "Video");
  }, 30_000);

  test("the tab and the dock are kept over a reload, and fill the window takes the conversation's place", async () => {
    const page = await open();
    await altOnce(page, 2, "Files");
    // A grading page brings up the player and leaves the keyboard on its own tab.
    const wheels = `document.querySelector('#dock [data-view="wheels"]')`;
    await page.eval(`${wheels}.focus(); ${wheels}.click()`);
    await page.until(`${PICKED} === "Video"`);
    expect(await page.eval<boolean>(`document.activeElement === ${wheels}`)).toBe(true);
    await altOnce(page, 2, "Files");
    await Bun.sleep(500); // the settings save a moment after the last change
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    await page.until(`${DOCKED} === "wheels"`);
    expect(await page.eval<string>(PICKED)).toBe("Files");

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
    await altOnce(page, 4, "Changes");
    await page.eval(`document.querySelector('#dock button[aria-label="Close the dock"]').click()`);
    await page.until(`document.querySelector("#dock").dataset.open === "false"`);
    expect(await page.eval<string>(PICKED)).toBe("Changes");
    await press(page, mod("j"));
    await page.until(`document.querySelector("#dock").dataset.open === "true"`);
    await page.until(`${DOCKED} === "curves"`);
    expect(await page.eval<string>(PICKED)).toBe("Changes");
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
    await sideShows(page, "Changes");
    await page.eval("document.activeElement?.blur()");
    await press(page, `{ key: "s" }`);
    await press(page, `{ key: " " }`);
    await Bun.sleep(300);
    expect(await page.eval<number>(clips)).toBe(before);
    expect(await page.eval<boolean>(`document.querySelector("#review-panel video").paused`)).toBe(
      true,
    );
  }, 60_000);

  test("below 1024 px there's no dock, and the switch is Conversation and Tabs", async () => {
    const page = await open({ width: 900, height: 800 });
    expect(await page.eval<boolean>(`!document.querySelector("#dock")`)).toBe(true);
    const names = await page.eval<string[]>(
      `[...document.querySelectorAll("header fieldset button")].map((b) => b.textContent)`,
    );
    expect(names).toEqual(["Conversation", "Tabs"]);
    await page.click("Tabs", "header button");
    await page.until(`document.querySelector("#review-panel").offsetWidth > 0`);
    expect(await page.eval<string[]>(TABS)).toEqual([
      "Video",
      "Files",
      "Side chat",
      COUNTED,
      "Colour",
    ]);
    await shot(page, "tabs-narrow.png");
    // All five fit a phone, each big enough for a finger.
    await page.view({ width: 360, height: 740 });
    await page.until("innerWidth === 360");
    expect(
      await page.eval<number[]>(`(() => {
        const tabs = document.querySelector("#side-tabs");
        return [tabs.scrollWidth - tabs.clientWidth, Math.min(...[...tabs.children].map((t) => t.offsetHeight))];
      })()`),
    ).toEqual([0, 40]);
    await shot(page, "tabs-phone.png");
  }, 30_000);

  test("Colour is Video in a window that's widened, and Colour again when it's narrow", async () => {
    const page = await open({ width: 900, height: 800 });
    await page.click("Tabs", "header button");
    await sideShows(page, "Colour");
    await page.until(`document.querySelector("#side-colour [aria-label='Clips']")`);
    await page.eval(`document.querySelector("#side-tab-colour").focus()`);
    await page.view({ width: 1440, height: 900 });
    await page.until(`${PICKED} === "Video"`);
    expect(await page.eval<number>(`document.querySelectorAll("#side-colour").length`)).toBe(0);
    await page.until(`document.querySelector("#review-panel video")?.offsetWidth > 0`);
    // Its tab had the keyboard and is gone: it's on the one picked, not dropped on the page.
    expect(await page.eval<string>("document.activeElement.id")).toBe("side-tab-video");
    await page.view({ width: 900, height: 800 });
    await page.until(`${PICKED} === "Colour"`);
    await page.until(`document.querySelector("#side-colour [aria-label='Clips']")`);
  }, 30_000);

  test("the video pauses when it goes out of sight, and the bottom pane's Play brings it back", async () => {
    const v = `document.querySelector("#review-panel video")`;
    // Looped, so that it stops only when it's paused, and muted, as nobody has clicked the page.
    const play = async (page: Page) => {
      await page.until(`${v}?.readyState >= 2`);
      await page.eval(`${v}.muted = ${v}.loop = true; ${v}.play()`);
      await page.until(`!${v}.paused && ${v}.currentTime > 0`);
    };
    const stopped = async (page: Page) => {
      await page.until(`${v}.paused`);
      const at = await page.eval<number>(`${v}.currentTime`);
      await Bun.sleep(200);
      expect(await page.eval<number>(`${v}.currentTime`)).toBe(at);
    };
    const page = await open();
    await play(page);
    await altOnce(page, 2, "Files");
    await stopped(page);
    // Back in sight it waits to be played.
    await altOnce(page, 1, "Video");
    await stopped(page);
    await play(page);
    await altOnce(page, 3, "Side chat");
    await stopped(page);
    await page.eval(`document.querySelector('#dock button[aria-label="Play"]').click()`);
    await page.until(`${PICKED} === "Video" && !${v}.paused`);
    await Bun.sleep(200);
    expect(await page.eval<boolean>(`${v}.paused`)).toBe(false);
    // The side panel shut.
    await page.eval(`document.querySelector('button[aria-label="Side panel"]').click()`);
    await page.until(`!document.querySelector("#review-panel").offsetWidth`);
    await stopped(page);

    const phone = await open({ width: 390, height: 844 });
    await phone.click("Tabs", "header button");
    await play(phone);
    await sideShows(phone, "Colour");
    await stopped(phone);
    await sideShows(phone, "Video");
    await play(phone);
    await phone.click("Conversation", "header button");
    await stopped(phone);
  }, 60_000);

  test("Files from the list: the open project's tab, from a shut side panel and from a phone's drawer", async () => {
    const files = `document.querySelector('#sidebar nav button[aria-label="Files of Lisbon interview"]')`;
    const shows = async (page: Page) => {
      await page.until(`document.querySelector("#side-library [data-group]")?.checkVisibility()`);
      expect(await page.eval<string>(PICKED)).toBe("Files");
      await page.until(`document.activeElement?.id === "side-tab-library"`);
      expect(await page.eval<boolean>(`!!document.querySelector('[role="dialog"]')`)).toBe(false);
    };
    const page = await open();
    await page.eval(`document.querySelector('button[aria-label="Side panel"]').click()`);
    await page.until(`!document.querySelector("#review-panel").offsetWidth`);
    await showOnly(page, "Lisbon interview");
    await page.eval(`${files}.click()`);
    await shows(page);
    // From a thread's menu, which gives the keyboard back to its own button as it shuts.
    await sideShows(page, "Video");
    await pickIn(page, 'button[aria-label^="More for Colour pass"]', "Files of Lisbon interview");
    await shows(page);
    // Another project's are over the thread, and the tab stays as it was.
    await sideShows(page, "Video");
    await showOnly(page, "Podcast episode 12");
    await page.click("Files", '#sidebar nav button[aria-label="Files of Podcast episode 12"]');
    await page.until(`document.querySelector('[role="dialog"] [data-group]')`);
    expect(await page.eval<string>(PICKED)).toBe("Video");

    const phone = await open({ width: 390, height: 844 });
    await phone.eval(`document.querySelector('button[aria-label="Show projects"]').click()`);
    await showOnly(phone, "Lisbon interview");
    await phone.eval(`${files}.click()`);
    await shows(phone);
  }, 60_000);

  test("a tab saved by the page before this one is picked, and its side chat's id is Side chat", async () => {
    const page = await open();
    const saved = {
      "layout.tabs": [
        { kind: "review", id: "review" },
        { kind: "chat", id: "c9", project: "p1" },
      ],
      "layout.picked": "c9",
    };
    await page.eval(`localStorage.setItem("mockingbird:prefs", ${JSON.stringify(JSON.stringify(saved))});
      window.stale = true; location.reload()`);
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    await page.until(`${PICKED} === "Side chat"`);
    expect(await page.eval<string[]>(TABS)).toHaveLength(4);
    // Saved as this page says it, so the next one picked isn't undone by a reload.
    await page.until(`(() => {
      const kept = JSON.parse(localStorage.getItem("mockingbird:prefs"));
      return kept["layout.picked"] === "chat" && kept["layout.chats"].p1 === "c9";
    })()`);
    // That chat is gone, and there's no other.
    await page.until(
      `document.querySelector("#side-chat").innerText.includes("No side chats yet")`,
    );
  }, 30_000);
});
