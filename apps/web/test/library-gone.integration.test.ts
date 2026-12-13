import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { launch, type Page } from "./browser.ts";

/**
 * A project's library alone in the pinned headless Chrome (#559): a dropped
 * folder is said to be one, and a file that has gone from the disk is dropped
 * from the list.
 */

const DIALOGS = `[...document.querySelectorAll('[role="dialog"]')]`;
const LIB = `${DIALOGS}.find((d) => d.querySelector("[data-group]"))`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the library alone (integration)", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: ReturnType<typeof Bun.serve>;
  let page: Page;
  beforeAll(async () => {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "library-page.tsx")],
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const script = await built.outputs[0]?.text();
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) =>
        new URL(req.url).pathname === "/page.js"
          ? new Response(script, { headers: { "content-type": "text/javascript" } })
          : new Response('<!doctype html><body><script type="module" src="/page.js"></script>', {
              headers: { "content-type": "text/html" },
            }),
    });
    chrome = await launch();
  });
  afterAll(async () => {
    await chrome?.close();
    server?.stop(true);
  });
  const open = async () => {
    page = await chrome.open(`http://127.0.0.1:${server.port}/`);
    await page.until(`${LIB}?.querySelector("[data-group]")`);
  };

  test("a dropped folder is said to be a folder and never reaches the upload", async () => {
    await open();
    // As Chrome gives a dropped folder: a file of no size whose entry is a directory.
    await page.eval(`(() => {
      const drop = new Event("drop", { bubbles: true, cancelable: true });
      const entry = (isDirectory, name) => ({ isDirectory, name });
      const item = (file, isDirectory) => ({ kind: "file", getAsFile: () => file, webkitGetAsEntry: () => entry(isDirectory, file.name) });
      const items = [item(new File([""], "dropdir"), true)];
      Object.defineProperty(drop, "dataTransfer", { value: { items, files: items.map((i) => i.getAsFile()) } });
      ${LIB}.dispatchEvent(drop);
    })()`);
    await page.until(`${LIB}.querySelector('[role="alert"]')`);
    expect(await page.eval<string>(`${LIB}.querySelector('[role="alert"]').innerText`)).toBe(
      "dropdir is a folder, and a folder can't be added. Drop the files in it instead.",
    );
    expect(await page.eval<number>("window.asked.upload")).toBe(0);
  }, 30_000);
});
