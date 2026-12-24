import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch } from "./browser.ts";

/**
 * The conversation's redraws and what a screen reader hears of it (#893, #914)
 * in the pinned headless Chrome. `/long` is
 * conversation-page.tsx.
 */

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
});
