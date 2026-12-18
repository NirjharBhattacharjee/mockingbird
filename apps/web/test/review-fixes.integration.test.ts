import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { allText, buildPage, launch } from "./browser.ts";
import { fill, history, PANEL, panelText, pick, q, rows, saved, versions } from "./hand-page.ts";

/**
 * Review's smaller behaviours (#666), in the pinned headless Chrome on the
 * in-page fake server: What changed with unsaved work, an open fold that stays
 * open when another save of its name arrives, the switch's tab roles, and the
 * wipe's pictures loading only when they're near.
 */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the Review tab's details (integration)",
  () => {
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

    const open = async (query = "") => {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1440, height: 900 });
      await page.goto(`http://127.0.0.1:${server.port}/?fake${query}#t2`);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.until(`${q('[aria-label="What to show"]')}`);
      return page;
    };

    test("the switch is a set of tabs, and wipes load their pictures lazily", async () => {
      const page = await open();
      const tabs = `[...${PANEL}.querySelectorAll('[role="tablist"][aria-label="What to show"] [role="tab"]')]`;
      expect(await page.eval<string[]>(`${tabs}.map((t) => t.textContent)`)).toEqual([
        "What changed",
        "History",
      ]);
      expect(
        await page.eval<string[]>(`${tabs}.map((t) => t.getAttribute("aria-selected"))`),
      ).toEqual(["true", "false"]);
      expect(await page.eval<number>(`${PANEL}.querySelectorAll("[aria-current]").length`)).toBe(0);
      await history(page);
      expect(
        await page.eval<string[]>(`${tabs}.map((t) => t.getAttribute("aria-selected"))`),
      ).toEqual(["false", "true"]);

      await page.click("What changed", "#review-panel button");
      const list = `${PANEL}.querySelector('[aria-label="What changed"]')`;
      await page.until(`${list}?.querySelector("button")`);
      await page.eval(`${list}.querySelector("button").click()`);
      await page.until(`${list}.querySelector('[role="slider"]')`);
      const wipe = `${list}.querySelector('[role="slider"]').parentElement`;
      expect(
        await page.eval<string[]>(`[...${wipe}.querySelectorAll("img")].map((i) => i.loading)`),
      ).toEqual(["lazy", "lazy"]);
    }, 60_000);

    test("unsaved work says so in What changed, not that nothing differs", async () => {
      const page = await open("&unsaved");
      await page.click("What changed", "#review-panel button");
      await page.until(
        `${allText(PANEL)}.includes("What changes shows once the agent's work is saved")`,
      );
      expect(await panelText(page)).not.toContain("Nothing differs");
    }, 60_000);

    test("an agent turn's unsaved work says so too, with the comparison held back (#686)", async () => {
      const page = await open("&pending");
      await page.click("What changed", "#review-panel button");
      await page.until(
        `${allText(PANEL)}.includes("What changes shows once the agent's work is saved")`,
      );
      expect(await panelText(page)).not.toContain("Nothing differs");
    }, 60_000);

    test("a thread with nothing to keep isn't said to differ in nothing (#686)", async () => {
      const page = await open("&nokeep");
      await page.click("What changed", "#review-panel button");
      await page.until(`${allText(PANEL)}.includes("This thread has no edit to keep")`);
      expect(await panelText(page)).not.toContain("Nothing differs");
    }, 60_000);

    test("an open fold stays open when another save of its name arrives", async () => {
      const page = await open();
      await rows(page);
      const start = await versions(page);
      await pick(page, "Clips", "Why Lisbon");
      await page.until(q('section[aria-label="Clip: Why Lisbon"]'));
      await fill(page, "Ends at", "51");
      await saved(page, start);
      await history(page);
      const first = `${PANEL}.querySelector('[aria-label="History"] > li')`;
      await page.until(`${first}?.innerText.includes("Changed by hand")`);
      await page.eval(`${first}.querySelector("button").click()`);
      await page.until(`${first}.querySelector("button").getAttribute("aria-expanded") === "true"`);

      // The same title again: the row is two saves now, and still open.
      await page.until(`!${PANEL}.querySelector('[data-hand="Ends at"]').disabled`);
      await fill(page, "Ends at", "50");
      await saved(page, start + 1);
      await page.until(`${first}.dataset.saves === "2"`);
      expect(
        await page.eval<string>(`${first}.querySelector("button").getAttribute("aria-expanded")`),
      ).toBe("true");
      expect(
        await page.eval<number>(
          `${first}.querySelectorAll('[aria-label="Earlier saves"] > li').length`,
        ),
      ).toBe(1);
    }, 60_000);
  },
);
