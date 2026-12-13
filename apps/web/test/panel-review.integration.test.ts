import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/**
 * The Review tab on the in-page fake server in the pinned headless Chrome
 * (#559): the newest version is marked and the Keep banner is in sight in the
 * default dock.
 */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the Review tab (integration)", () => {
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
    await chrome?.close();
    server?.stop(true);
  });

  /** The fake's second thread, with the dock open on Review at its default height, or shut with the list in the panel. */
  const open = async (dock = true): Promise<Page> => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    const saved = JSON.stringify({ layout: { dock, tab: "review" } });
    await page.eval(`localStorage.setItem("mockingbird:prefs", ${JSON.stringify(saved)})`);
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    await page.until(
      dock
        ? `document.querySelector('#dock-panel [data-version]')`
        : `document.querySelector("ol > li")`,
    );
    return page;
  };

  test("the newest version is marked, and the Keep banner shows without scrolling the dock", async () => {
    const page = await open();
    expect(await page.eval<string>(`document.querySelector("#dock-panel").innerText`)).toContain(
      "Latest",
    );
    const fits = await page.eval<boolean>(`(() => {
      const dock = document.querySelector("#dock-panel").getBoundingClientRect();
      const keep = [...document.querySelectorAll("#dock-panel button")].find((b) => b.innerText === "Keep this version");
      return !!keep && keep.getBoundingClientRect().bottom <= dock.bottom;
    })()`);
    expect(fits).toBe(true);
  }, 30_000);
});
