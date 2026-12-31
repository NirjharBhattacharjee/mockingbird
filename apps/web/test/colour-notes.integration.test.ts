import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { launch } from "./browser.ts";
import { DIALOG, SIZES } from "./screens.ts";
import { servePage, shot } from "./serve.ts";

/** The list of colour notes (#1395), on the fake: said yes to and forgotten, at both widths. */

const rows = `[...${DIALOG}.querySelectorAll("li")].map((li) => li.innerText)`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("colour notes", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(() => close?.());

  for (const { width, height, screens } of SIZES) {
    test(`each note has its date and whose word it is, at ${width} wide`, async () => {
      const screen = screens.find((s) => s.name === "colour notes") as (typeof screens)[number];
      const page = await chrome.open("about:blank");
      await page.view({ width, height, dark: true });
      await page.goto(`http://127.0.0.1:${server.port}/?fake${screen.at}`);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await screen.go?.(page);
      await shot(page, `colour-notes-${width}`);

      // The newest first.
      const before = await page.eval<string[]>(rows);
      expect(before).toHaveLength(3);
      expect(before[0]).toContain("A grade you liked in Interview");
      expect(before[1]).toContain("An agent wrote this");
      expect(before[2]).toContain("You said yes");
      expect(before.join()).toMatch(/\d{1,2} [A-Z][a-z]+ \d{4}/);

      await page.click("Yes, that's right", "[data-colour-notes] button");
      await page.until(`${rows}[1].includes("You said yes")`);

      await page.eval(
        `document.querySelector('[aria-label="Forget: My phone goes blue indoors"]').click()`,
      );
      // The one in the question that's asked first, not another note's.
      await page.click("Forget", '[role="dialog"]:not([data-colour-notes]) button');
      await page.until(`document.querySelectorAll('[data-colour-notes] li').length === 2`);
      await page.close();
    }, 60_000);
  }

  test("a long unbroken word wraps in the question, and Escape gives the keyboard back", async () => {
    const path = "/Users/me/Movies/Interviews/LUTs/SLog3_SGamut3Cine_to_Rec709_warm_v2.cube";
    for (const { width, height, screens } of SIZES) {
      const screen = screens.find((s) => s.name === "colour notes") as (typeof screens)[number];
      const page = await chrome.open("about:blank");
      await page.view({ width, height, dark: true });
      await page.goto(`http://127.0.0.1:${server.port}/?fake${screen.at}`);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.eval(`window.colourNote = "${path}"`);
      await screen.go?.(page);
      if (width < 1024) {
        // A press gives its button the keyboard, which a scripted click doesn't.
        await page.key("Escape");
        await page.until(`!${DIALOG}`);
        await page.eval(`(() => {
          const b = [...document.querySelectorAll("#review-panel button")].find((b) => b.textContent === "Colour notes");
          b.focus();
          b.click();
        })()`);
        await page.until(`${DIALOG}?.querySelector("li")`);
      }
      await page.eval(`document.querySelector('[aria-label="Forget: ${path}"]').click()`);
      const asked = `document.querySelector('[role="dialog"]:not([data-colour-notes])')`;
      await page.until(asked);
      expect(await page.eval<number>(`${asked}.scrollWidth - ${asked}.clientWidth`)).toBe(0);
      await page.key("Escape");
      await page.until(`!${asked}`);
      await page.key("Escape");
      await page.until(`!${DIALOG}`);
      await Bun.sleep(300);
      expect(
        await page.eval<string>(
          "document.activeElement.ariaLabel ?? document.activeElement.textContent",
        ),
      ).toBe(width < 1024 ? "Colour notes" : "More");
      await page.close();
    }
  }, 60_000);
});
