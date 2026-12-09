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
  /** What `/api/state` answers a page that isn't on the fake: nothing, until a test says so. */
  let state: object | undefined;

  beforeAll(async () => {
    const dist = buildPage();
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const { pathname } = new URL(req.url);
        if (pathname.startsWith("/api/")) {
          return pathname === "/api/state" && state
            ? Response.json(state)
            : Response.json({ error: "The workspace isn't running." }, { status: 500 });
        }
        const path = join(dist, pathname);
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
      // What went wrong is on the failed step's row, not only inside it (#404).
      "There's no transcript yet. Transcribe the video first.",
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
      await page.eval<string>(
        `[...document.querySelectorAll('[role="log"] section')].at(-1).innerText`,
      ),
    ).toContain("Warm film");
  }, 30_000);

  test("a question takes a typed answer, and the title and its step say it waits (#419)", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t1");
    await page.until(`document.body.innerText.includes("Which look should the short have?")`);
    expect(await page.eval<string>("document.title")).toBe("Needs you · mockingbird");
    expect(await text(page)).toContain("Waiting for you");
    await page.type('section input[type="text"]', "Sam Rivera");
    await page.click("Send answers", "section button");
    await page.until(`document.body.innerText.includes("Thanks, carrying on")`);
    expect(
      await page.eval<string>(
        `[...document.querySelectorAll('[role="log"] section')].at(-1).innerText`,
      ),
    ).toContain("Sam Rivera");
    // The look question in "Titles for the episode" still waits, so the title still says so.
    expect(await page.eval<string>("document.title")).toBe("Needs you · mockingbird");
    expect(await text(page)).not.toContain("Waiting for you");
  }, 30_000);

  test("a question put aside answers no, and Enter in the box points to the question (#419)", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t1");
    await page.until(`document.body.innerText.includes("Which look should the short have?")`);
    // The thread is held on a question: Enter says to answer it, not to wait.
    await page.type("#message", "Hurry up");
    await page.eval(
      `document.querySelector("#message").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
    );
    await page.until(`document.body.innerText.includes("Answer the question above")`);
    expect(await text(page)).not.toContain("The agent is still working");
    await page.click("Put aside", "section button");
    // The fake answers "All right, I won't." to a no.
    await page.until(`document.body.innerText.includes("All right, I won't.")`);
    expect(await text(page)).not.toContain("Thanks, carrying on");
    expect(await text(page)).toContain("Not answered");
  }, 30_000);

  test("sending a message streams the reply", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t4");
    await page.until(`document.body.innerText.includes("What should we do with your video?")`);
    await shot(page, "new-thread-light");
    // The fake holds the reply before its last word until the test has looked at it.
    await page.eval("window.holdFake = true");
    await page.type("#message", "Cut the pauses");
    await page.click("Send");
    // Seen part way through, then whole: the reply arrives in pieces.
    await page.until(`document.body.innerText.includes("Show you the")`);
    expect(await text(page)).not.toContain("Show you the result");
    await page.eval("delete window.holdFake");
    await page.until(`document.body.innerText.includes("Show you the result")`);
    expect(await text(page)).toContain("Cut the pauses");
    expect(await page.eval<string>(`document.querySelector("textarea").value`)).toBe("");
  }, 30_000);

  test("while the agent works: Enter says why, the line counts the time, a draft survives a reload (#422)", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t4");
    await page.eval("window.holdFake = true");
    await page.type("#message", "Cut the pauses");
    await page.click("Send");
    await page.until(`document.querySelector("[data-progress]")?.innerText.match(/\\d+ s/)`);
    await page.type("#message", "Then add captions");
    await page.eval(
      `document.querySelector("#message").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
    );
    await page.until(`document.body.innerText.includes("The agent is still working")`);
    expect(await page.eval<string>(`document.querySelector("#message").value`)).toBe(
      "Then add captions",
    );
    // A real reload: a page that's still the old one would keep the text without trying.
    await page.eval("window.before = true; location.reload()");
    await page.until(`!window.before && document.documentElement.dataset.ready === "true"`);
    await page.until(`document.querySelector("#message")?.value === "Then add captions"`);
  }, 30_000);

  test("a step the user stopped reads as stopped, with what was done before it (#422)", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t1");
    await page.until(`document.body.innerText.includes("Done before the stop: Pauses.")`);
    const row = await page.eval<string>(
      `[...document.querySelectorAll('[role="log"] button')].find((b) => b.innerText.startsWith("Render")).innerText`,
    );
    expect(row).toContain("Stopped");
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

    // The open drawer has the keyboard, and Escape gives it back to the button that opened it.
    const focus = (inside: string) =>
      phone.eval<boolean>(
        `document.querySelector(${JSON.stringify(inside)}).contains(document.activeElement)`,
      );
    expect(await focus("aside")).toBe(true);
    expect(await phone.eval<boolean>(`document.querySelector("main [inert]") !== null`)).toBe(true);
    await phone.eval(
      `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
    );
    await phone.until(`document.activeElement.getAttribute("aria-label") === "Show projects"`);
    expect(await phone.eval<boolean>(`document.querySelector("main [inert]") === null`)).toBe(true);
  }, 30_000);

  test("a thread's draft and attached files are still there after a look at another thread", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t4");
    await page.type("#message", "Trim the intro to five seconds");
    await page.eval(`(() => {
      const files = new DataTransfer();
      files.items.add(new File(["a clip"], "clip.mov"));
      const input = document.querySelector('input[type="file"]');
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    const attached = `document.querySelector('[aria-label="Attached files"]')?.innerText.includes("clip.mov")`;
    await page.until(attached);
    expect(
      await page.eval<string>(`document.querySelector('form [role="status"]').textContent`),
    ).toBe("1 file attached");

    await page.click("Colour pass");
    await page.until(`document.querySelector("h1").textContent === "Colour pass"`);
    expect(await page.eval<string>(`document.querySelector("textarea").value`)).toBe("");
    expect(await page.eval<boolean>(`!!(${attached})`)).toBe(false);

    await page.click("Trim the intro");
    await page.until(attached);
    expect(await page.eval<string>(`document.querySelector("textarea").value`)).toBe(
      "Trim the intro to five seconds",
    );
  }, 30_000);

  test("a page that can't reach its server says so, and trying again opens it", async () => {
    const page = await chrome.open(`http://127.0.0.1:${server.port}/`);
    await page.until(`document.body.innerText.includes("The workspace isn't running.")`);
    expect(await page.eval<string | undefined>("document.documentElement.dataset.ready")).toBe(
      undefined,
    );
    state = { projects: [], agents: [] };
    await page.click("Try again");
    await page.until(`document.documentElement.dataset.ready === "true"`);
    expect(await text(page)).toContain("Welcome to mockingbird");
  }, 30_000);

  test("a Chrome that's gone fails its commands instead of leaving them waiting", async () => {
    const other = await launch();
    const page = await other.open("about:blank");
    // Caught here, not with expect().rejects: that would wait for it before Chrome is closed.
    const waiting = page.eval("new Promise(() => {})").catch((e: Error) => e.message);
    await other.close();
    expect(await waiting).toContain("Chrome exited");
    await expect(page.eval("1")).rejects.toThrow("Chrome exited");
    await other.close(); // already gone: there's no exit to wait for
  }, 30_000);
});
