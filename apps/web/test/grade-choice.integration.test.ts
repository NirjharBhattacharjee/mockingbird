import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, dockShows, launch, type Page, SETTLED, saveGrade } from "./browser.ts";

/**
 * A grade not saved yet when the agent changes the same clip (#661, #728): the
 * Colour tab asks "Keep mine" or "Use the agent's", and what's saved after is
 * the one picked. The fake's agent grades in its turn from `window.agentGrade`,
 * and each `grade` op the page sends is read from `window.fakeGradeOps`.
 */

type Op = { op: string; id: string; grade: Record<string, unknown> | null };
const ops = (page: Page) => page.eval<Op[]>("window.fakeGradeOps");
const status = `(document.querySelector("#dock [role=status]")?.textContent ?? "")`;
const EXPOSURE = `document.querySelector('[role="slider"][aria-label="Exposure"]').getAttribute("aria-valuenow")`;
const saveOff = `[...document.querySelectorAll("#dock button")].find((b) => b.textContent.includes("Save grade")).disabled`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("keep mine or use the agent's", () => {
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

  /** Thread t2 on Colour, with Warm film unsaved on clip 1 and the agent having darkened that clip since. */
  const conflict = async () => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1600, height: 1000, dark: true });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
    await page.until(SETTLED);
    await page.eval("window.fakeGradeOps = []");
    await page.click("Warm film", "#dock-panel button");
    await page.until(`${status} === "Unsaved on clip 1"`);

    await page.eval(`window.agentGrade = { c1: { exposure: -0.5 } }`);
    await page.type("#message", "Make the opening darker");
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Send").click()`,
    );
    await page.until(`${status} === "Clip 1 changed while yours was unsaved."`, 10_000);
    // Nothing is saved over the agent's change until one is picked.
    expect(await page.eval<boolean>(saveOff)).toBe(true);
    await saveGrade(page);
    await Bun.sleep(200);
    expect(await ops(page)).toEqual([]);
    return page;
  };

  test("Keep mine saves the grade moved by hand over the agent's", async () => {
    const page = await conflict();
    await page.click("Keep mine", "#dock button");
    await page.until(`${status} === "Unsaved on clip 1"`);
    // Mine shows, not the agent's exposure.
    expect(await page.eval<string>(EXPOSURE)).toBe("0");
    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    expect(await ops(page)).toEqual([{ op: "grade", id: "c1", grade: { look: "warm-film" } }]);
    await page.until(`${status} === "Saved just now"`);
    expect(await page.eval<string>(EXPOSURE)).toBe("0");
  }, 60_000);

  test("Use the agent's drops the grade moved by hand and saves nothing", async () => {
    const page = await conflict();
    await page.click("Use the agent's", "#dock button");
    await page.until(`!/changed while|Unsaved/.test(${status})`);
    expect(await page.eval<string>(EXPOSURE)).toBe("-0.5");
    await page.until(`document.querySelector('[aria-label="Clip 1, Opening line, graded"]')`);
    expect(await page.eval<boolean>(saveOff)).toBe(true);
    await Bun.sleep(200);
    expect(await ops(page)).toEqual([]);
  }, 60_000);
});
