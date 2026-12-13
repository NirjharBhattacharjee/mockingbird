import { expect, test } from "bun:test";
import { join } from "node:path";
import { launch, type Page } from "./browser.ts";

/**
 * The Review tab's strip alone in the pinned headless Chrome (#559): what
 * shows when a newer version arrives.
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
