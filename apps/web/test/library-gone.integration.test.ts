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
      ${LIB}.querySelector("[data-drop]").dispatchEvent(drop);
    })()`);
    await page.until(`${LIB}.querySelector('[role="alert"]')`);
    expect(await page.eval<string>(`${LIB}.querySelector('[role="alert"]').innerText`)).toBe(
      "dropdir is a folder, and a folder can't be added. Drop the files in it instead.",
    );
    expect(await page.eval<number>("window.asked.upload")).toBe(0);
  }, 30_000);

  test("only dragged files are taken: text dragged over it isn't (#911)", async () => {
    await open();
    const taken = (set: string) =>
      page.eval<[boolean, string]>(`(() => {
        const dataTransfer = new DataTransfer();
        ${set};
        // Chrome ignores a set dropEffect outside a real drag, so it's a plain field here.
        Object.defineProperty(dataTransfer, "dropEffect", { value: "copy", writable: true });
        const over = new DragEvent("dragover", { dataTransfer, bubbles: true, cancelable: true });
        ${LIB}.querySelector("[data-drop]").dispatchEvent(over);
        return [over.defaultPrevented, dataTransfer.dropEffect];
      })()`);
    // Text is refused, not left to the browser, which would open a link over the page.
    expect(await taken(`dataTransfer.setData("text/plain", "words")`)).toEqual([true, "none"]);
    expect(await taken(`dataTransfer.items.add(new File(["x"], "a.mp4"))`)).toEqual([true, "copy"]);
  }, 30_000);

  const tiles = () =>
    page.eval<number>(`${LIB}.querySelectorAll('[data-group="Footage"] li').length`);

  test("a file that has gone from the disk says so in the viewer, and leaves the list", async () => {
    await open();
    expect(await tiles()).toBe(1);
    await page.eval("window.vanish()");
    await page.eval(`${LIB}.querySelector('[data-group="Footage"] button').click()`);
    await page.until(`${DIALOGS}.some((d) => d.querySelector('[role="alert"]'))`);
    const said = await page.eval<string>(
      `${DIALOGS}.find((d) => d.querySelector('[role="alert"]')).innerText`,
    );
    expect(said).toContain("This file is gone.");
    expect(said).not.toContain("kind of file");
    expect(await tiles()).toBe(0);
  }, 30_000);

  test("a file the browser can't play still says it's a kind that can't be shown", async () => {
    await open();
    await page.eval(`${LIB}.querySelector('[data-group="Footage"] button').click()`);
    await page.until(`${DIALOGS}.some((d) => d.querySelector('[role="alert"]'))`);
    await page.until("window.asked.library >= 2");
    expect(await page.eval<string>(`${DIALOGS}.at(-1).innerText`)).toContain("kind of file");
    expect(await tiles()).toBe(1);
  }, 30_000);

  test("a change the server refuses reloads the list", async () => {
    await open();
    await page.eval("window.vanish()");
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const r = ${LIB}.querySelector('button[aria-label="More for talk.mp4"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    const remove = `[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.innerText.includes("Remove"))`;
    await page.until(remove);
    await page.eval(`${remove}.click()`);
    await page.until(`${DIALOGS}.some((d) => d.innerText.includes("Remove talk.mp4?"))`);
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.innerText === "Remove").click()`,
    );
    await page.until("window.asked.changes === 1");
    await page.until(`window.asked.library >= 2`);
    await page.until(`!${LIB}.innerText.includes("talk.mp4")`);
  }, 30_000);
});
