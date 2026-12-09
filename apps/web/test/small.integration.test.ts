import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/**
 * Small things in the conversation and the shell (#411), in the pinned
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
  /** Presses a button as a person does: it takes the focus, then the click. */
  const press = (page: Page, label: string) =>
    page.eval(`(() => {
      const b = [...document.querySelectorAll("button")].find((e) => e.textContent.includes(${JSON.stringify(label)}) || e.getAttribute("aria-label") === ${JSON.stringify(label)});
      b.focus();
      b.click();
    })()`);
  /** A new thread in "Podcast episode 12", open, with its message box up. */
  const fresh = async (page: Page) => {
    await press(page, "New thread in Podcast episode 12");
    await page.until(`document.querySelector("#message")`);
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
    expect(await rows(page, "New thread")).toBe(1);
    // Once the first is made, another can be.
    await press(page, "New thread in Podcast episode 12");
    await page.until(
      `${NAV}.filter((b) => b.querySelector("span")?.innerText === "New thread").length === 2`,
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
});
