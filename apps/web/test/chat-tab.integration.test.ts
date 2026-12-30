import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type launch, openIn, type Page, pickIn, sideShows } from "./browser.ts";
import { CHAT, MENU, NEW, newChat, openMenu } from "./chat-page.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The side panel's Side chat tab, one for all of a project's side chats, in the pinned headless
 * Chrome on the in-page fake server (`?fake`), where a chat sent "Ask me" waits on an answer. With
 * MOCKINGBIRD_SHOTS set to a folder, it saves the tab with no chat, a chat, the menu and the warning.
 */

const TAB = `document.querySelector("#side-chat")`;
const DIALOG = `document.querySelector('[role="dialog"]')`;
const names = `[...document.querySelectorAll('[role="menuitemradio"]')].map((m) => m.textContent.trim())`;
const LONG = "Suggest five titles for this video that say it's about moving to Lisbon";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the Side chat tab", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  let last: Page | undefined;
  /** The fake's second thread, on the Side chat tab, with nothing kept from the test before. */
  const open = async (width = 1440) => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view({ width, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.eval("localStorage.clear(); window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    await page.until(`document.querySelector("#review-panel video")`);
    if (width < 1024) await page.click("Tabs", "header button");
    await sideShows(page, "Side chat");
    return page;
  };
  /** A new chat with a message sent in it, which names it, and its answer in. */
  const chat = async (page: Page, text: string) => {
    await newChat(page);
    await page.type("#side-message", text);
    await page.click("Send", "#side-chat section button");
    await page.until(`${CHAT} === ${JSON.stringify(text.slice(0, 48))}`);
    const done = text === "Ask me" ? "Go ahead with it?" : "Show you the result";
    await page.until(`${TAB}.innerText.includes("${done}")`);
  };
  /** Deletes the chat called `name` from the menu. */
  const remove = async (page: Page, name: string) => {
    await pickIn(page, MENU, `Delete ${name}`);
    await page.until(`${DIALOG}?.innerText.includes("Delete ${name}?")`);
    await page.until(
      `[...${DIALOG}.querySelectorAll("button")].some((b) => b.innerText === "Delete" && !b.disabled)`,
    );
  };
  const focused = `(document.activeElement.getAttribute("aria-label") ?? document.activeElement.textContent.trim())`;

  test("with no chat yet it says so, with what several cost, and New chat starts one", async () => {
    const page = await open();
    const said = await page.eval<string>(`${TAB}.innerText`);
    expect(said).toContain("No side chats yet");
    expect(said).toContain("several running at once use your plan faster");
    expect(await page.eval<boolean>(`!!document.querySelector("${MENU}")`)).toBe(false);
    await shot(page, "chat-none");
    await page.click("New chat", NEW);
    await page.until(`${CHAT} === "New chat"`);
    await page.until(`${TAB}.querySelector("#side-message")`);
    // Two with no message yet are told apart, the latest first.
    await page.click("New chat", NEW);
    await page.until(`${CHAT} === "New chat 2"`);
    await openMenu(page);
    expect(await page.eval<string[]>(names)).toEqual(["New chat 2", "New chat"]);
  }, 60_000);

  test("one picked stays while another is newer, and each project keeps its own", async () => {
    const page = await open();
    await chat(page, "First");
    await chat(page, "Second");
    await pickIn(page, MENU, "First");
    await page.until(`${CHAT} === "First"`);
    // The keyboard is back on the menu's button.
    await page.until(`${focused} === "Side chat: First"`);
    await page.eval(`location.hash = "t4"`);
    await page.until(openIn("Podcast episode 12"));
    await page.until(`${TAB}?.innerText.includes("No side chats yet")`);
    await chat(page, "Over here");
    await page.eval(`location.hash = "t2"`);
    await page.until(`${CHAT} === "First"`);
    await page.eval(`location.hash = "t4"`);
    await page.until(`${CHAT} === "Over here"`);
  }, 60_000);

  test("two windows, each on its own project, both keep the side chat they show", async () => {
    const one = await open();
    const two = await chrome.open("about:blank");
    try {
      await two.view({ width: 1440, height: 900 });
      await two.goto(`http://127.0.0.1:${server.port}/?fake#t4`);
      await two.until(`document.documentElement.dataset.ready === "true"`);
      await sideShows(two, "Side chat");
      // Both were open before either had a chat to keep.
      await chat(one, "First");
      await chat(two, "Over here");
      await two.until(
        `Object.keys(JSON.parse(localStorage.getItem("mockingbird:prefs"))["layout.chats"]).length === 2`,
      );
    } finally {
      await two.close();
    }
  }, 60_000);

  test("the row at 360 px: a long name is cut and New chat isn't pushed off", async () => {
    const page = await open();
    await chat(page, "Ask me");
    await chat(page, LONG);
    for (const width of [360, 484]) {
      await page.eval(
        `document.querySelector("#review-panel").parentElement.style.setProperty("--review", "${width}px")`,
      );
      await page.until(`document.querySelector("#review-panel").offsetWidth === ${width}`);
      const row = await page.eval<Record<string, boolean>>(`(() => {
        const panel = document.querySelector("#review-panel").getBoundingClientRect();
        const box = (e) => e.getBoundingClientRect();
        const [menu, add] = [document.querySelector("${MENU}"), document.querySelector("${NEW}")];
        const tabs = document.querySelector("#side-tabs");
        const mark = document.querySelector("#side-tab-chat .bg-warning");
        const words = document.createRange();
        words.selectNodeContents(document.querySelector("#side-tab-chat").firstChild);
        return {
          cut: menu.firstChild.scrollWidth > menu.firstChild.clientWidth || ${width} > 400,
          apart: box(menu).right <= box(add).left,
          inside: box(add).right <= panel.right,
          whole: add.scrollWidth <= add.clientWidth,
          // The tabs still fit, with how many changes there are and the mark of the one that waits.
          tabs: tabs.scrollWidth <= tabs.clientWidth && /Changes \\d/.test(tabs.textContent),
          // In the tab it's of, and not over its words: beside them, or above in a narrow panel.
          marked: box(mark).width > 0 && box(mark).right <= box(mark.closest("button")).right,
          clear: box(mark).left >= box(words).right || box(mark).bottom <= box(words).top + 1,
          // The one that waits isn't the one on screen, so the menu that has it says so.
          other: !!menu.querySelector("[data-other]") && menu.ariaLabel.endsWith(", another one needs you"),
        };
      })()`);
      expect(row).toEqual({
        cut: true,
        apart: true,
        inside: true,
        whole: true,
        tabs: true,
        marked: true,
        clear: true,
        other: true,
      });
      await shot(page, `chat-${width}`);
    }
    await openMenu(page);
    expect(await page.eval<string[]>(names)).toEqual([LONG.slice(0, 48), "Ask me needs you"]);
    await shot(page, "chat-menu");
    // On the one that waits, there's no other to point to.
    await page.key("Escape");
    await page.until(`!document.querySelector('[role="menu"]')`);
    await pickIn(page, MENU, "Ask me");
    await page.until(`${CHAT} === "Ask me" && !document.querySelector("[data-other]")`);
  }, 60_000);

  test("a new chat that's slow to come leaves you on the tab you went to, and is there after", async () => {
    const page = await open();
    await chat(page, "First");
    await page.eval("window.holdThread = true");
    await page.click("New chat", NEW);
    await sideShows(page, "Files");
    await page.eval(
      `document.querySelector("#side-tab-library").focus(); delete window.holdThread`,
    );
    await Bun.sleep(500);
    expect(await page.eval<boolean>(`${TAB}.checkVisibility()`)).toBe(false);
    expect(await page.eval<string>(focused)).toBe("Files");
    await sideShows(page, "Side chat");
    await page.until(`${CHAT} === "New chat"`);
  }, 60_000);

  test("deleting: another chat, the one showing and the last, with the warning and the keyboard", async () => {
    const page = await open();
    for (const name of ["First", "Second", "Third"]) await chat(page, name);
    await page.type("#side-message", "Half a thought");
    await remove(page, "Second");
    expect(await page.eval<string>(`${DIALOG}.innerText`)).toContain(
      "Its messages and its copy of the edit are deleted for good. The video and the other chats stay.",
    );
    await shot(page, "chat-delete");
    // Called off, everything is as it was.
    await page.click("Cancel", '[role="dialog"] button');
    await page.until(`!${DIALOG}`);
    await page.until(`${focused} === "Side chat: Third"`);
    // Another one goes, and the one on screen stays, with what's being written in it.
    await remove(page, "Second");
    await page.click("Delete", '[role="dialog"] button');
    await page.until(`!${DIALOG}`);
    await page.until(`${focused} === "Side chat: Third"`);
    expect(await page.eval<string>(`document.querySelector("#side-message").value`)).toBe(
      "Half a thought",
    );
    const drafts = `Object.keys(sessionStorage).filter((k) => k.startsWith("mockingbird:draft:")).length`;
    expect(await page.eval<number>(drafts)).toBe(1);
    // The one on screen hands over to the latest left, and its draft goes.
    await remove(page, "Third");
    await page.click("Delete", '[role="dialog"] button');
    await page.until(`${CHAT} === "First"`);
    await page.until(`!${DIALOG} && ${focused} === "Side chat: First"`);
    expect(await page.eval<number>(drafts)).toBe(0);
    // The last one: New chat has the keyboard.
    await remove(page, "First");
    await page.click("Delete", '[role="dialog"] button');
    await page.until(`${TAB}.innerText.includes("No side chats yet")`);
    await page.until(`!${DIALOG} && ${focused} === "New chat"`);
  }, 60_000);

  test("a waiting chat in the thread list opens its project on that chat", async () => {
    const page = await open();
    await chat(page, "Ask me");
    await chat(page, "Later one");
    const row = `document.querySelector('#sidebar [data-side-chat="p1"] button')`;
    // Its project is open, so the side panel says it and the list doesn't.
    expect(await page.eval<boolean>(`!!${row}`)).toBe(false);

    // From another project, with another tab picked and the side panel shut.
    await page.eval(`location.hash = "t4"`);
    await page.until(row);
    expect(await page.eval<string>(`${row}.innerText.replace(/\\s+/g, " ")`)).toBe(
      "Ask me Side chat · Lisbon interview",
    );
    await sideShows(page, "Video");
    await page.eval(`document.querySelector('button[aria-label^="Side panel"]').click()`);
    await page.until(`!document.querySelector("#review-panel").offsetWidth`);
    await page.eval(`${row}.click()`);
    await page.until(openIn("Lisbon interview"));
    await page.until(`${CHAT} === "Ask me"`);
    await page.until(`${TAB}.checkVisibility() && ${TAB}.innerText.includes("Go ahead with it?")`);
    // The row pressed went with its project, and the keyboard is on the tab.
    await page.until(`document.activeElement.id === "side-tab-chat"`);

    // In the same project, its open thread settled: the side panel is gone, and the list says it.
    await page.eval(`location.hash = "t2"`);
    await page.until(`${CHAT} === "Ask me"`);
    await pickIn(page, MENU, "Later one");
    await pickIn(page, 'button[aria-label="More for Colour pass"]', "Settle");
    await page.click("Settle", '[role="dialog"] button');
    await page.until(row);
    await page.eval(`${row}.click()`);
    await page.until(`${CHAT} === "Ask me"`);
    expect(await page.eval<string>("location.hash")).toBe("#t1");
  }, 60_000);

  test("below 1024 px it opens from the list's drawer to the tabs, on that chat", async () => {
    const page = await open(390);
    await chat(page, "Ask me");
    await page.eval(`location.hash = "t4"`);
    await page.until(`${TAB}?.innerText.includes("No side chats yet")`);
    await page.click("Conversation", "header button");
    await page.eval(`document.querySelector('button[aria-label="Show projects"]').click()`);
    const row = `document.querySelector('#sidebar [data-side-chat="p1"] button')`;
    await page.until(row);
    await page.eval(`${row}.click()`);
    await page.until(`${CHAT} === "Ask me" && ${TAB}.checkVisibility()`);
    expect(
      await page.eval<number[]>(
        `["${MENU}", "${NEW}"].map((s) => document.querySelector(s).offsetHeight)`,
      ),
    ).toEqual([40, 40]);
    await shot(page, "chat-phone");
  }, 60_000);
});
