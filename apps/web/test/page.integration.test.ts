import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GIT_WORDS, launch, type Page, showOnly } from "./browser.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The built page in the pinned headless Chrome, on the in-page fake server
 * (`?fake`). With MOCKINGBIRD_SHOTS set to a folder, it also saves
 * screenshots there: light, dark and phone width.
 */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the page (integration)", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  /** What `/api/state` answers a page that isn't on the fake: nothing, until a test says so. */
  let state: object | undefined;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage((req) => {
      const { pathname } = new URL(req.url);
      if (!pathname.startsWith("/api/")) return;
      return pathname === "/api/state" && state
        ? Response.json(state)
        : Response.json({ error: "The workspace isn't running." }, { status: 500 });
    }));
  });
  afterAll(async () => {
    await close?.();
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

  /** Picks `item` from the menu behind the button labelled `label`, opened with a real press. */
  const menu = async (page: Page, label: string, item: string) => {
    await menuItem(page, label, item);
    await page.until(`document.querySelector('[role="dialog"]')`);
  };
  /** The same, without waiting for a dialog; with no label, from the menu that's open. */
  const menuItem = async (page: Page, label: string | undefined, item: string) => {
    if (label) await press(page, label);
    const found = `[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.innerText.includes(${JSON.stringify(item)}))`;
    await page.until(found);
    await page.eval(`${found}.click()`);
  };
  const press = async (page: Page, label: string) => {
    await page.until(`document.querySelector('button[aria-label=${JSON.stringify(label)}]')`);
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const r = document.querySelector('button[aria-label=${JSON.stringify(label)}]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
  };
  const dialog = (page: Page) =>
    page.eval<string>(`document.querySelector('[role="dialog"]').innerText`);
  const nav = (page: Page) => page.eval<string>(`document.querySelector("#sidebar").innerText`);
  /** What the list's Settled entry says: "Settled threads: 2". */
  const settled = (page: Page) =>
    page.eval<string>(`document.querySelector('button[aria-label^="Settled threads"]').ariaLabel`);

  test("a new window opens the conversation used last, and a folder that's open is gone to (#410)", async () => {
    const page = await open({ width: 1280, height: 820 });
    await page.until(`document.querySelector("h1").innerText === "Short for Instagram"`);
    expect(await page.eval<string>("location.hash")).toBe("#t1");

    await page.click("Colour pass");
    await page.click("Open a folder");
    await page.until(`document.querySelector('[role="dialog"]')`);
    expect(await dialog(page)).toContain("Its versions are kept in a hidden folder inside it.");
    await page.type('[role="dialog"] input', "/Users/me/Movies/Podcast 12");
    await page.click("Open", '[role="dialog"] button');
    await page.until(`!document.querySelector('[role="dialog"]')`);
    await page.until(`document.querySelector("h1").innerText === "Trim the intro"`);
    expect(
      await page.eval<string>(`document.querySelector('main [role="status"]').innerText`),
    ).toBe("Podcast episode 12 is already open. It's in the list.");
    expect(await text(page)).not.toMatch(GIT_WORDS);
  }, 30_000);

  test("the desktop app says where versions go before its folder picker, and the box stays while it's open (#410)", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t2");
    await page.eval(
      `window.mockingbirdDesktop = { pickFolder: () => new Promise((ok) => { window.picked = ok; }) }`,
    );
    await page.click("Open a folder");
    await page.until(`document.querySelector('[role="dialog"]')`);
    expect(await dialog(page)).toContain("Its versions are kept in a hidden folder inside it.");
    await page.click("Choose a folder", '[role="dialog"] button');
    await page.until("window.picked");
    // Escape while the picker is open leaves the box, so its answer can't land in another one.
    await page.key("Escape");
    await Bun.sleep(100);
    expect(await page.eval<boolean>(`!!document.querySelector('[role="dialog"]')`)).toBe(true);
    await page.eval(`window.picked("/Users/me/Movies/Podcast 12")`);
    await page.until(`!document.querySelector('[role="dialog"]')`);
    await page.until(`document.querySelector("h1").innerText === "Trim the intro"`);
    expect(
      await page.eval<string>(`document.querySelector('main [role="status"]').innerText`),
    ).toBe("Podcast episode 12 is already open. It's in the list.");
  }, 30_000);

  test("a project is renamed, archived after saying what that does, and brought back (#410)", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t6");
    await showOnly(page, "Podcast episode 12");
    await menu(page, "More for Podcast episode 12", "Rename project");
    await page.eval(`document.querySelector('[role="dialog"] input').select()`);
    await page.text("Episode 12");
    await page.click("Rename", '[role="dialog"] button');
    await page.until(`document.querySelector('section[aria-label="Episode 12"]')`);

    await menu(page, "More for Episode 12", "Archive project");
    const said = await dialog(page);
    expect(said).toContain("Archive Episode 12?");
    expect(said).toContain("Its folder and everything in it stay on this computer.");
    expect(said).toContain("Bring it back from Archived projects");
    await shot(page, "archive-confirm");
    await page.click("Archive", '[role="dialog"] button');
    // Its open thread waits on a question, which would be out of sight (#913).
    const alert = `document.querySelector('[role="dialog"] [role="alert"]')`;
    await page.until(alert);
    expect(await page.eval<string>(`${alert}.innerText`)).toBe(
      "Stop the agent before archiving this project.",
    );
    await page.key("Escape");
    await page.until(`!document.querySelector('[role="dialog"]')`);
    await page.click("Stop");
    await page.until(`document.body.innerText.includes("Stopped.")`);
    await menu(page, "More for Episode 12", "Archive project");
    await dialog(page);
    await page.click("Archive", '[role="dialog"] button');
    await page.until(`!document.querySelector('section[aria-label="Episode 12"]')`);
    // Its open thread closed with it.
    await page.until(`document.querySelector("h1").innerText === "mockingbird"`);

    await page.until(`!document.querySelector("#sidebar").innerText.includes("Episode 12")`);

    await menuItem(page, "Showing Lisbon interview", "Archived projects (1)");
    await menuItem(page, undefined, "Bring back Episode 12");
    // It's back among the others, with its threads.
    await page.until(`document.querySelector('button[aria-label="Showing all projects"]')`);
    expect(await nav(page)).toMatch(/Trim the intro[\s\S]*Episode 12/);
  }, 30_000);

  test("every project's settled threads are in one entry, and a thread is deleted after a confirm (#410, #537)", async () => {
    const page = await open({ width: 1280, height: 820 }, "#t2");
    // One entry at the list's foot, above Agents, for every project: no row per project.
    expect(await settled(page)).toBe("Settled threads: 2");
    expect(await nav(page)).toMatch(/Settled threads[\s\S]*Agents/);

    // One the agent is working in can't be.
    await menu(page, "More for Short for Instagram", "Delete");
    expect(await dialog(page)).toContain("Its messages, its versions and its renders are deleted");
    await page.click("Delete", '[role="dialog"] button');
    await page.until(`document.querySelector('[role="dialog"] [role="alert"]')`);
    expect(
      await page.eval<string>(`document.querySelector('[role="dialog"] [role="alert"]').innerText`),
    ).toBe("Stop the agent before deleting this thread.");
    await page.click("Cancel", '[role="dialog"] button');
    await page.until(`!document.querySelector('[role="dialog"]')`);

    await menu(page, "More for Colour pass", "Delete");
    await shot(page, "delete-confirm");
    await page.click("Delete", '[role="dialog"] button');
    await page.until(`!document.querySelector('[role="dialog"]')`);
    await page.until(`document.querySelector("h1").innerText === "mockingbird"`);
    await page.until(`!document.querySelector("nav").innerText.includes("Colour pass")`);

    // A settled one is there with its project's name, and can be deleted from there too.
    await page.click("", 'button[aria-label="Settled threads: 2"]');
    await page.until(`document.querySelector('[aria-label="Settled threads"]')`);
    const list = await page.eval<string>(
      `document.querySelector('[aria-label="Settled threads"]').innerText`,
    );
    expect(list).toMatch(
      /First rough cut\s+Lisbon interview[\s\S]*Cold open, first try\s+Podcast episode 12/,
    );
    await shot(page, "settled");
    await page.click("", 'button[aria-label="Delete First rough cut"]');
    await page.until(`document.querySelector('[role="dialog"]')`);
    await page.click("Delete", '[role="dialog"] button');
    await page.until(`!document.body.innerText.includes("First rough cut")`);
    expect(await settled(page)).toBe("Settled threads: 1");
  }, 30_000);

  test("a page that can't reach its server says so, and trying again opens it", async () => {
    const page = await chrome.open(`http://127.0.0.1:${server.port}/`);
    page.expectError(/^500 from .*\/api\/(state|prefs)$/);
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
