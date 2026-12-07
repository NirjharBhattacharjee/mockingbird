import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, GIT_WORDS, launch, type Page } from "./browser.ts";

/**
 * The built page in the pinned headless Chrome, on the in-page fake server
 * (`?fake`). With MOCKINGBIRD_SHOTS set to a folder, it also saves
 * screenshots there: light, dark and phone width.
 */

const shots = process.env.MOCKINGBIRD_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.shot(join(shots, `${name}.png`));
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the page (integration)", () => {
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
    await chrome?.close();
    server?.stop(true);
  });

  const open = async (o: { width: number; height: number; dark?: boolean }, hash = "") => {
    const page = await chrome.open("about:blank");
    await page.view(o);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  const text = (page: Page) => page.eval<string>("document.body.innerText");

  test("lists the projects, opens a thread, answers its question", async () => {
    const page = await open({ width: 1280, height: 820 });
    await shot(page, "empty-light");
    const sidebar = await page.eval<string>(`document.querySelector("nav").textContent`);
    expect(sidebar).toContain("Lisbon interview");
    expect(sidebar).toContain("Podcast episode 12");
    expect(sidebar).toContain("Needs you");

    await page.click("Short for Instagram");
    await page.until(`document.body.innerText.includes("Which look should the short have?")`);
    const conversation = await text(page);
    for (const seen of [
      "Cut the pauses and add captions",
      "finding the pauses",
      "Didn't work",
      "Stopped.",
      "The agent stopped answering",
      "Allowed",
    ]) {
      expect(conversation).toContain(seen);
    }
    expect(conversation).not.toMatch(GIT_WORDS);
    expect(conversation).not.toContain(".mockingbird");
    await shot(page, "thread-light");

    await page.click("Warm film", "section button");
    await page.until(`document.body.innerText.includes("Thanks, carrying on")`);
    const after = await text(page);
    expect(after).not.toContain("The agent needs you");
    expect(
      await page.eval<string>(`[...document.querySelectorAll("section")].at(-1).innerText`),
    ).toContain("Warm film");
  }, 30_000);

  test("sending a message streams the reply", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t4");
    await page.until(`document.body.innerText.includes("What should we do with your video?")`);
    await shot(page, "new-thread-light");
    await page.type("#message", "Cut the pauses");
    await page.click("Send");
    // Seen part way through, then whole: the reply arrives in pieces.
    await page.until(`document.body.innerText.includes("On it.")`);
    expect(await text(page)).not.toContain("Show you the result");
    await page.until(`document.body.innerText.includes("Show you the result")`);
    expect(await text(page)).toContain("Cut the pauses");
    expect(await page.eval<string>(`document.querySelector("textarea").value`)).toBe("");
  }, 30_000);

  test("dark, and phone width with the list as a drawer, without sideways scrolling", async () => {
    const dark = await open({ width: 1280, height: 820, dark: true }, "#t1");
    await dark.until(`document.body.innerText.includes("Which look should the short have?")`);
    await shot(dark, "thread-dark");

    const phone = await open({ width: 390, height: 844 }, "#t1");
    await phone.until(`document.body.innerText.includes("Which look should the short have?")`);
    const wide = `document.documentElement.scrollWidth > window.innerWidth`;
    expect(await phone.eval<boolean>(wide)).toBe(false);
    await shot(phone, "thread-phone");
    await phone.click("", 'button[aria-label="Show projects"]');
    await phone.until(`document.querySelector("aside").getBoundingClientRect().left >= 0`);
    await shot(phone, "drawer-phone");
    expect(await phone.eval<boolean>(wide)).toBe(false);
    expect(await text(phone)).not.toMatch(GIT_WORDS);
  }, 30_000);
});
