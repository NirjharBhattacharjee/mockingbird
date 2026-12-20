import { afterAll, beforeAll, describe, test } from "bun:test";
import { buildPage, launch } from "./browser.ts";

// TEMPORARY probe for #776: not to be merged.
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("probe 776", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    const dist = buildPage();
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const p = new URL(req.url).pathname;
        return new Response(Bun.file(`${dist}${p === "/" ? "/index.html" : p}`));
      },
    });
    chrome = await launch();
  });
  afterAll(async () => {
    await chrome?.close();
    server?.stop(true);
  });
  test("alt+2 once, 12 times", async () => {
    const out: string[] = [];
    for (let i = 0; i < 12; i++) {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1440, height: 900 });
      await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.eval("localStorage.clear(); window.stale = true; location.reload()");
      await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
      await page.until(`document.querySelector('[data-row="Clips"]')`);
      await page.eval(`window.__log = [];
        addEventListener("keydown", (e) => window.__log.push(["win", e.code, e.defaultPrevented]));
        document.addEventListener("keydown", (e) => window.__log.push(["doc", e.code]), true)`);
      const state = `JSON.stringify({
        active: document.activeElement?.outerHTML.slice(0, 100),
        overlay: document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]').length,
        w: innerWidth, mm: matchMedia("(min-width: 64rem)").matches,
        tabs: [...document.querySelectorAll('#side-tabs [role="tab"]')].map((t) => t.textContent.trim() + (t.getAttribute("aria-selected") === "true" ? "*" : "")),
        log: window.__log })`;
      const before = await page.eval<string>(state);
      for (const n of [1, 2, 3]) {
        await page.eval(
          `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, altKey: true, key: "2", code: "Digit2" }))`,
        );
        await Bun.sleep(n === 1 ? 300 : 1000);
        out.push(`#${i} press${n} ${await page.eval<string>(state)} BEFORE ${n === 1 ? before : ""}`);
      }
    }
    console.log(`PROBE776\n${out.join("\n")}`);
  }, 120_000);
});
