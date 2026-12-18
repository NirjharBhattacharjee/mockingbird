import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page, sideShows } from "./browser.ts";

/**
 * Small things in the conversation and the shell (#411, #416), in the pinned
 * headless Chrome on the in-page fake server (`?fake`).
 */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("small fixes to the page", () => {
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

  const open = async (o: { width: number; height: number }, hash = "") => {
    const page = await chrome.open("about:blank");
    await page.view(o);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  const NAV = `[...document.querySelectorAll("nav button")]`;
  const rows = (page: Page, title: string) =>
    page.eval<number>(
      `${NAV}.filter((b) => b.querySelector("span")?.innerText === ${JSON.stringify(title)}).length`,
    );
  const title = (page: Page) => page.eval<string>(`document.querySelector("h1").innerText`);
  /** Presses a button as a person does: it takes the focus, then the click. */
  const press = (page: Page, label: string) =>
    page.eval(`(() => {
      const b = [...document.querySelectorAll("button")].find((e) => e.textContent.includes(${JSON.stringify(label)}) || e.getAttribute("aria-label") === ${JSON.stringify(label)});
      b.focus();
      b.click();
    })()`);
  /** Whether a button with this text has the focus: the page body's own text would name everything. */
  const focusOn = (page: Page, label: string) =>
    page.eval<boolean>(
      `document.activeElement?.tagName === "BUTTON" && document.activeElement.textContent.includes(${JSON.stringify(label)})`,
    );
  /** A new thread in "Podcast episode 12", open, with its message box up. */
  const fresh = async (page: Page) => {
    await press(page, "New thread in Podcast episode 12");
    await page.until(`document.querySelector("#message")`);
  };
  /** Sends a message and waits until the agent has said its last word. */
  const say = async (page: Page, text: string) => {
    await page.type("#message", text);
    await page.click("Send", 'button[type="submit"]');
    await page.until(`document.body.innerText.includes(${JSON.stringify(text)})`);
    await page.until(`!document.querySelector("[data-progress]")`, 20_000);
  };

  test("a double click on a project's + makes one conversation (#411)", async () => {
    const page = await open({ width: 1280, height: 820 });
    // Two clicks in one go, before the page can have heard of the first thread.
    await page.eval(`(() => {
      const b = document.querySelector('button[aria-label="New thread in Podcast episode 12"]');
      b.click();
      b.click();
    })()`);
    await page.until(`document.querySelector("#message")`);
    await Bun.sleep(300);
    // Numbered after the project's four, its settled one counted (#410).
    expect(await rows(page, "New thread 5")).toBe(1);
    expect(await rows(page, "New thread 6")).toBe(0);
    // Once the first is made, another can be, with the next number.
    await press(page, "New thread in Podcast episode 12");
    await page.until(
      `${NAV}.filter((b) => b.querySelector("span")?.innerText === "New thread 6").length === 1`,
    );
  }, 30_000);

  test("a message sent twice at once goes once, and doesn't come back into the box (#411)", async () => {
    const page = await open({ width: 1280, height: 820 });
    await fresh(page);
    await page.type("#message", "x".repeat(2000));
    await page.eval(`(() => {
      const send = document.querySelector('button[type="submit"]');
      send.click();
      send.click();
    })()`);
    await page.until(`document.querySelectorAll('[role="log"] div.bg-primary').length >= 1`);
    await Bun.sleep(400);
    expect(
      await page.eval<number>(`document.querySelectorAll('[role="log"] div.bg-primary').length`),
    ).toBe(1);
    expect(await page.eval<string>(`document.querySelector("#message").value`)).toBe("");
  }, 30_000);

  test("a link in a reply opens in a tab of its own that can't reach the workspace (#416)", async () => {
    const page = await open({ width: 1280, height: 820 });
    await fresh(page);
    await page.type("#message", "see [the docs](https://example.com/docs)");
    await page.click("Send", 'button[type="submit"]');
    await page.until(`document.querySelector('[role="log"] a[href="https://example.com/docs"]')`);
    const link = await page.eval<{ target: string; rel: string }>(`(() => {
      const a = document.querySelector('[role="log"] a[href="https://example.com/docs"]');
      return { target: a.target, rel: a.rel };
    })()`);
    expect(link.target).toBe("_blank");
    expect(link.rel.split(" ").sort()).toEqual(["noopener", "noreferrer"]);
  }, 30_000);

  test("what a person sends comes into view, even from far up the conversation (#416)", async () => {
    const page = await open({ width: 1000, height: 420 });
    await fresh(page);
    await say(page, "one");
    await say(page, "two");
    const log = `document.querySelector('[role="log"]').parentElement`;
    expect(await page.eval<boolean>(`${log}.scrollHeight > ${log}.clientHeight + 100`)).toBe(true);
    // Scrolled to the top to read, with the box still there to write in.
    await page.eval(`${log}.scrollTop = 0`);
    await Bun.sleep(150);
    await say(page, "three");
    await Bun.sleep(150);
    expect(
      await page.eval<boolean>(`${log}.scrollHeight - ${log}.scrollTop - ${log}.clientHeight < 48`),
    ).toBe(true);
  }, 60_000);

  test("a dialog closed any way gives focus back to the button that opened it (#416)", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t2");
    // Go back to this is on the Review tab, in its History.
    await sideShows(page, "Review");
    await page.click("History", "#review-panel button");
    for (const [opener, close] of [
      ["New project", "Escape"],
      ["New project", "Cancel"],
      ["Open a folder", "Escape"],
      ["Open a folder", "Cancel"],
      ["Go back to this", "Cancel"],
    ] as const) {
      await page.until(
        `[...document.querySelectorAll("button")].some((b) => b.textContent.includes(${JSON.stringify(opener)}))`,
      );
      await press(page, opener);
      await page.until(`document.querySelector('[role="dialog"]')`);
      if (close === "Escape") {
        await page.eval(
          `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
        );
      } else {
        await page.click(close, '[role="dialog"] button');
      }
      await page.until(`!document.querySelector('[role="dialog"]')`);
      await Bun.sleep(150);
      expect(await focusOn(page, opener)).toBe(true);
    }
  }, 30_000);

  test("back and forward move between conversations, and an address pasted over this one opens it (#416)", async () => {
    const page = await open({ width: 1280, height: 820 });
    const hash = () => page.eval<string>("location.hash");
    await page.click("Trim the intro");
    await page.until(`location.hash === "#t4"`);
    await page.click("A short from the middle");
    await page.until(`location.hash === "#t5"`);
    expect(await title(page)).toBe("A short from the middle");

    await page.eval("history.back()");
    await page.until(`document.querySelector("h1").innerText === "Trim the intro"`);
    expect(await hash()).toBe("#t4");
    await page.eval("history.forward()");
    await page.until(`document.querySelector("h1").innerText === "A short from the middle"`);
    await page.eval("history.back()");
    await page.eval("history.back()");
    // Back to the conversation the window opened on: the one used last (#410).
    await page.until(`document.querySelector("h1").innerText === "Short for Instagram"`);
    expect(await hash()).toBe("#t1");

    // Another conversation's address, typed or pasted into the same window.
    await page.eval(`location.hash = "#t2"`);
    await page.until(`document.querySelector("h1").innerText === "Colour pass"`);
    // Nothing but the thread was added to the address.
    expect(await page.eval<string>("location.search + location.hash")).toBe("?fake#t2");
  }, 30_000);

  test("Back after the open thread is deleted goes to the one before, not to the deleted one (#559)", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t4");
    await page.click("A short from the middle");
    await page.until(`location.hash === "#t5"`);
    // Opened with a real press, as a menu needs.
    const at = await page.eval<{ x: number; y: number }>(`(() => {
      const r = document.querySelector('button[aria-label="More for A short from the middle"]').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    await page.until(`document.querySelector('[role="menuitem"]')`);
    await page.eval(
      `[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.innerText.includes("Delete")).click()`,
    );
    await page.click("Delete", '[role="dialog"] button');
    await page.until(`location.hash === ""`);
    await page.eval("history.back()");
    await page.until(`document.querySelector("h1")?.innerText === "Trim the intro"`);
    expect(await page.eval<string>("location.hash")).toBe("#t4");
  }, 30_000);
});
