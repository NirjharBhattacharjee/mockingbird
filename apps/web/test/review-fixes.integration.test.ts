import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { allText, type launch, sideShows } from "./browser.ts";
import { fill, history, PANEL, panelText, pick, q, rows, saved, versions } from "./hand-page.ts";
import { servePage } from "./serve.ts";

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
    let close: (() => Promise<void>) | undefined;
    let server: ReturnType<typeof Bun.serve>;

    beforeAll(async () => {
      ({ server, chrome, close } = await servePage());
    });
    afterAll(async () => {
      await close?.();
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
      // One tab stop, each tab pointing at its panel.
      expect(await page.eval<number[]>(`${tabs}.map((t) => t.tabIndex)`)).toEqual([0, -1]);
      const pointed = `${tabs}.map((t) => document.getElementById(t.getAttribute("aria-controls"))?.getAttribute("role"))`;
      expect(await page.eval<string[]>(pointed)).toEqual(["group", "group"]);
      const press = (key: string) =>
        page.eval(
          `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "${key}" }))`,
        );
      await sideShows(page, "Review");
      await page.eval(`${tabs}[0].focus()`);
      for (const [key, name] of [
        ["ArrowRight", "History"],
        ["ArrowRight", "What changed"],
        ["ArrowLeft", "History"],
        ["Home", "What changed"],
        ["End", "History"],
      ] as const) {
        await press(key);
        await page.until(
          `document.activeElement.textContent === "${name}" && document.activeElement.getAttribute("aria-selected") === "true"`,
        );
      }
      expect(await page.eval<number[]>(`${tabs}.map((t) => t.tabIndex)`)).toEqual([-1, 0]);

      await page.click("What changed", "#review-panel button");
      // The picked tab is remembered, and the next test types in Video's.
      await sideShows(page, "Video");
      const list = `${PANEL}.querySelector('[aria-label="What changed"]')`;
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

    test("a change added above the rows leaves each as it was: shut, or open with its wipe where it is", async () => {
      const page = await open();
      await rows(page);
      const start = await versions(page);
      const list = `[...${PANEL}.querySelectorAll('[aria-label="What changed"] > li')]`;
      const row = (words: string) => `${list}.find((li) => li.innerText.includes("${words}"))`;
      const line = (words: string) => `${row(words)}.querySelector("button[aria-expanded]")`;
      const slider = `${row("Clip 5")}.querySelector('[role="slider"]')`;
      await sideShows(page, "Review");
      await page.until(`${row("Clip 1")}?.querySelector('[role="slider"]')`);
      await page.eval(`${line("Clip 1")}.click(), ${line("Clip 5")}.click()`);
      await page.until(slider);
      await page.eval(
        `${slider}.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }))`,
      );
      await page.until(`${slider}.ariaValueNow === "0"`);

      await sideShows(page, "Video");
      await pick(page, "Clips", "Why Lisbon");
      await page.until(q('section[aria-label="Clip: Why Lisbon"]'));
      await fill(page, "Ends at", "51");
      await saved(page, start);
      await sideShows(page, "Review");
      await page.until(`${list}.length === 8`);
      expect(await page.eval<string>(`${line("Clip 1")}.ariaExpanded`)).toBe("false");
      expect(await page.eval<string>(`${line("Clip 5")}.ariaExpanded`)).toBe("true");
      expect(await page.eval<string>(`${slider}.ariaValueNow`)).toBe("0");
      await sideShows(page, "Video");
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
