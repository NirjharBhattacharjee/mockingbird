import { expect, test } from "bun:test";
import { join } from "node:path";
import { launch, type Page } from "./browser.ts";

/**
 * The Review tab's strip alone in the pinned headless Chrome (#559): what
 * shows when a newer version arrives, and the wipe's keys after a press.
 */

const SLIDER = `document.querySelector('[role="slider"]')`;

/** The strip's page, served for the length of `run`. */
async function strip(run: (page: Page) => Promise<void>) {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "panel-strip-page.tsx")],
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const script = await built.outputs[0]?.text();
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req) =>
      new URL(req.url).pathname === "/page.js"
        ? new Response(script, { headers: { "content-type": "text/javascript" } })
        : new Response('<!doctype html><body><script type="module" src="/page.js"></script>', {
            headers: { "content-type": "text/html" },
          }),
  });
  const chrome = await launch();
  try {
    const page = await chrome.open(`http://127.0.0.1:${server.port}/`);
    await page.until(SLIDER);
    await run(page);
  } finally {
    await chrome.close();
    server.stop(true);
  }
}

const on = !!process.env.MOCKINGBIRD_INTEGRATION;

test.skipIf(!on)(
  "a newer version arriving under a picked change still shows its pictures",
  () =>
    strip(async (page) => {
      // The third change is picked, then the agent saves a version with one change.
      await page.click("Clip 3 trimmed", "button");
      await page.eval("window.newest(2)");
      await page.until(`document.querySelector("h3")?.textContent === "One trim"`);
      expect(await page.eval<boolean>(`!!${SLIDER}`)).toBe(true);
    }),
  60_000,
);

test.skipIf(!on)(
  "the wipe's arrow keys work right after a press on the picture",
  () =>
    strip(async (page) => {
      const at = await page.eval<{ x: number; y: number }>(`(() => {
        const b = ${SLIDER}.parentElement.getBoundingClientRect();
        return { x: b.left + b.width * 0.3, y: b.top + b.height / 2 };
      })()`);
      await page.mouse("down", at.x, at.y);
      await page.mouse("up", at.x, at.y);
      const value = () => page.eval<number>(`Number(${SLIDER}.getAttribute("aria-valuenow"))`);
      const pressed = await value();
      expect(pressed).not.toBe(50);
      expect(await page.eval<boolean>(`document.activeElement === ${SLIDER}`)).toBe(true);
      await page.eval(
        `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }))`,
      );
      expect(await value()).toBe(pressed - 2);
    }),
  60_000,
);

test.skipIf(!on)(
  "a change whose footage changed since says so beside its picture (#635)",
  () =>
    strip(async (page) => {
      const said = () => page.eval<boolean>(`document.body.innerText.includes("Footage changed")`);
      expect(await said()).toBe(false);
      await page.click("Clip 2 trimmed", "button");
      await page.until(`document.body.innerText.includes("Footage changed since this version")`);
      await page.click("Clip 3 trimmed", "button");
      await page.until(`!document.body.innerText.includes("Footage changed")`);
    }),
  60_000,
);
