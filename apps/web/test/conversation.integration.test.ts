import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/**
 * The conversation's redraws, what a screen reader hears of it, and how it and
 * the page around it fit a small window (#893, #914, #951), in the pinned
 * headless Chrome. `/long` is conversation-page.tsx, anything else the built
 * page on the in-page fake server (`?fake`). With MOCKINGBIRD_SHOTS set to a
 * folder, it saves screenshots there.
 */

const shot = async (page: Page, name: string) => {
  const shots = process.env.MOCKINGBIRD_SHOTS;
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.shot(join(shots, `${name}.png`));
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the conversation", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    const dist = buildPage();
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "conversation-page.tsx")],
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const script = await built.outputs[0]?.text();
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const { pathname } = new URL(req.url);
        const type = (t: string) => ({ headers: { "content-type": t } });
        if (pathname === "/long.js") return new Response(script, type("text/javascript"));
        if (pathname === "/long") {
          const html = '<!doctype html><body><script type="module" src="/long.js"></script>';
          return new Response(html, type("text/html"));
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

  const open = async (o: { width: number; height: number }, hash = "") => {
    const page = await chrome.open("about:blank");
    await page.view(o);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };

  test("a piece of a reply or a key typed draws none of the 2,000 items before it again (#893)", async () => {
    const page = await chrome.open(`http://127.0.0.1:${server.port}/long`);
    await page.until("document.documentElement.dataset.drawn");
    // The count counts: the first draw read every message and every tool.
    expect(
      await page.eval<number>("Number(document.documentElement.dataset.drawn)"),
    ).toBeGreaterThanOrEqual(1000);
    expect(await page.eval<number>("window.piece(20).drawn")).toBe(0);
    expect(await page.eval<number>("window.key(20).drawn")).toBe(0);
    // The reply itself is drawn, and so is an old row whose step reads differently now.
    const log = `document.querySelector('[role="log"]').innerText`;
    expect(await page.eval<string>(log)).toContain("On it. word word");
    expect(await page.eval<string>(log)).toContain("Didn't work");
    await page.eval(
      `window.add({ id: "again", at: Date.now(), kind: "tool", name: "Bash", state: "done" })`,
    );
    expect(await page.eval<string>(log)).toContain("Tried again");
    expect(await page.eval<string>(log)).not.toContain("Didn't work");
  }, 60_000);

  test("the turn's seconds aren't read out as they pass (#914)", async () => {
    const page = await chrome.open(`http://127.0.0.1:${server.port}/long`);
    await page.until(`document.querySelector("[data-progress]")`);
    const line = `document.querySelector("[data-progress]").innerText`;
    // What changes in the log where a screen reader looks, while the seconds on screen do change.
    const heard = await page.eval<string[]>(`(async () => {
      const heard = [];
      const before = ${line};
      const seen = new MutationObserver((all) => {
        for (const m of all)
          if (!m.target.parentElement?.closest('[aria-hidden="true"]')) heard.push(m.target.textContent);
      });
      seen.observe(document.querySelector('[role="log"]'), { subtree: true, childList: true, characterData: true });
      const end = Date.now() + 10000;
      while (${line} === before && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
      if (${line} === before) heard.push("the seconds never changed");
      return heard;
    })()`);
    expect(heard).toEqual([]);
    expect(await page.eval<string>(line)).toMatch(/^Working… \d+ s$/);
  }, 60_000);

  test("a smaller window keeps the newest words in view, unless the user scrolled up (#951)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t1");
    await page.until(`document.body.innerText.includes("Which look should the short have?")`);
    const BOX = `document.querySelector('[role="log"]').parentElement`;
    const left = `(${BOX}.scrollHeight - ${BOX}.scrollTop - ${BOX}.clientHeight)`;
    await page.until(`${left} < 2`);
    // Several sizes one after another, as a window's edge being dragged gives.
    for (const height of [800, 700, 600]) await page.view({ width: 1440, height });
    for (const [width, height] of [
      [1440, 500],
      [1100, 500],
    ] as const) {
      await page.view({ width, height });
      await page.until(`innerWidth === ${width} && innerHeight === ${height} && ${left} < 2`, 3000);
    }
    await shot(page, "2-smaller-window");

    await page.eval(`${BOX}.scrollTop = 0`);
    await Bun.sleep(200);
    await page.view({ width: 1100, height: 400 });
    await page.until("innerHeight === 400");
    await Bun.sleep(200);
    expect(await page.eval<number>(`${BOX}.scrollTop`)).toBe(0);
  }, 60_000);

  test("in a narrow window a notice leaves the tab row in sight (#951)", async () => {
    const page = await open({ width: 800, height: 600 }, "#t2");
    await page.click("Tabs", "header button");
    const clear = async (role: string) => {
      const notice = `document.querySelector('main > [role="${role}"]')`;
      await page.until(notice);
      return page.eval<boolean>(
        `${notice}.getBoundingClientRect().top >= document.querySelector("#side-tabs").parentElement.getBoundingClientRect().bottom`,
      );
    };
    // The fake server's own state can't be copied, so what's asked of it fails.
    await page.eval(`(() => {
      const copy = window.structuredClone;
      window.structuredClone = () => {
        window.structuredClone = copy;
        throw new Error("That couldn't be saved.");
      };
    })()`);
    await page.click("", 'button[aria-label="New thread in Podcast episode 12"]');
    expect(await clear("alert")).toBe(true);
    await shot(page, "3-notice");
    await page.click("", '[role="alert"] button[aria-label="Dismiss"]');

    // A folder that's open already gets a note, not an error, in the same place.
    await page.click("Open a folder");
    await page.type('[role="dialog"] input', "/Users/me/Movies/Podcast 12");
    await page.click("Open", '[role="dialog"] button');
    expect(await clear("status")).toBe(true);
  }, 60_000);

  test("the System theme's card holds its picture, and no card's words are cut in any font (#951)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await page.click("", 'button[aria-label="Settings"]');
    await page.until(`document.querySelector('input[name="theme"]')`);
    await shot(page, "4-settings");
    // A card spills when what's in it is wider than the card.
    const spilled = await page.eval<string[]>(
      `[...document.querySelectorAll('label:has(input[name="theme"])')].filter((l) => [...l.children].some((c) => !c.matches("input") && c.getBoundingClientRect().right > l.getBoundingClientRect().right)).map((l) => l.innerText)`,
    );
    expect(spilled).toEqual([]);
    // Words are cut when they're wider than the box that hides the rest of them.
    const cut = `[...document.querySelectorAll('label:has(input[name="theme"]) .truncate')].filter((n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().width > n.getBoundingClientRect().width + 0.5; }).map((n) => n.innerText)`;
    const fonts = await page.eval<number>(`document.querySelectorAll('input[name="font"]').length`);
    expect(fonts).toBe(5);
    for (let i = 0; i < fonts; i++) {
      await page.eval(`document.querySelectorAll('input[name="font"]')[${i}].click()`);
      await page.until(`document.querySelectorAll('input[name="font"]')[${i}].checked`);
      await shot(page, `4-settings-font-${i}`);
      expect({ font: i, cut: await page.eval<string[]>(cut) }).toEqual({ font: i, cut: [] });
    }
  }, 60_000);
});
