import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { launch, Page } from "./browser.ts";
import { serveScript } from "./serve.ts";

/**
 * A project's library alone in the pinned headless Chrome (#559): a dropped
 * folder is said to be one, and a file that has gone from the disk is dropped
 * from the list.
 */

const DIALOGS = `[...document.querySelectorAll('[role="dialog"]')]`;
const LIB = `${DIALOGS}.find((d) => d.querySelector("[data-group]"))`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the library alone (integration)", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  let page: Page;
  beforeAll(async () => {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "library-page.tsx")],
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const script = await built.outputs[0]?.text();
    ({ server, chrome, close } = await serveScript(script));
  });
  afterAll(async () => {
    await close?.();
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

  const ROWS = `${LIB}.querySelectorAll('[data-group="Footage"] [data-file]')`;
  const files = () => page.eval<number>(`${ROWS}.length`);
  /** Picks the first file, so its preview and what can be done with it show. */
  const pick = async () => {
    await page.eval(`${ROWS}[0].focus(), ${ROWS}[0].click()`);
    await page.until(`${LIB}.querySelector('button[aria-label="Play talk.mp4"]')`);
  };
  const play = () =>
    page.eval(`${LIB}.querySelector('button[aria-label="Play talk.mp4"]').click()`);

  test("a file that has gone from the disk says so in the viewer, and leaves the list", async () => {
    await open();
    expect(await files()).toBe(1);
    await pick();
    await page.eval("window.vanish()");
    await play();
    await page.until(`${DIALOGS}.some((d) => d.querySelector('[role="alert"]'))`);
    const said = await page.eval<string>(
      `${DIALOGS}.find((d) => d.querySelector('[role="alert"]')).innerText`,
    );
    expect(said).toContain("This file is gone.");
    expect(said).not.toContain("kind of file");
    expect(await files()).toBe(0);
    // The keyboard stays in the viewer, not on the tree under it.
    await page.until(
      `${DIALOGS}.find((d) => d.querySelector('[role="alert"]')).contains(document.activeElement)`,
    );
    // What opened it went with the file, so the row that took its place gets the keyboard.
    await page.key("Escape");
    await page.until(`!${DIALOGS}.some((d) => d.querySelector('[role="alert"]'))`);
    await page.until(`document.activeElement.dataset.key === "pictures"`);
  }, 30_000);

  test("a file the browser can't play still says it's a kind that can't be shown", async () => {
    await open();
    await pick();
    await play();
    await page.until(`${DIALOGS}.some((d) => d.querySelector('[role="alert"]'))`);
    await page.until("window.asked.library >= 2");
    expect(await page.eval<string>(`${DIALOGS}.at(-1).innerText`)).toContain("kind of file");
    expect(await files()).toBe(1);
  }, 30_000);

  /** Picks `item` from the menu of talk.mp4, opened with a real press. */
  const menu = async (item: string) => {
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const r = ${LIB}.querySelector('button[aria-label="More for talk.mp4"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    const found = `[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.innerText.includes("${item}"))`;
    await page.until(found);
    await page.eval(`${found}.click()`);
    await page.until(`${DIALOGS}.some((d) => d.innerText.includes("${item} talk.mp4"))`);
    // The dialog's own button.
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.innerText === "${item}").click()`,
    );
    await page.until("window.asked.changes === 1");
  };
  const said = `${LIB}.querySelector('[aria-label="Picked file"]').innerText.trim()`;

  test("a file renamed to the name it has, and gone later, is gone, and no other is picked for it", async () => {
    await open();
    await pick();
    await menu("Rename");
    await page.until(`!${DIALOGS}.some((d) => d.innerText.includes("Rename talk.mp4"))`);
    await page.until("window.asked.library >= 2");
    await page.eval(`window.hold(["another.mp4"])`);
    await page.until(`${ROWS}[0]?.dataset.key === "footage/another.mp4"`);
    expect(await page.eval<string>(said)).toStartWith("This file is gone.");
  }, 30_000);

  test("a file removed here is let go, not said to be gone, however late the server's word of it is", async () => {
    await open();
    await page.eval(`window.hold(["a.mp4", "talk.mp4"])`);
    await page.until(`${ROWS}.length === 2`);
    await page.eval(`[...${ROWS}].find((r) => r.dataset.key === "footage/talk.mp4").click()`);
    await page.until(`${LIB}.querySelector('button[aria-label="More for talk.mp4"]')`);
    await page.eval("window.slowly(60)");
    await menu("Remove");
    await page.until(`${ROWS}.length === 1`);
    expect(await page.eval<string>(said)).toBe("Pick a file to see it here.");
  }, 30_000);

  test("a change the server refuses reloads the list", async () => {
    await open();
    await pick();
    await page.eval("window.vanish()");
    await menu("Remove");
    await page.until(`window.asked.library >= 2`);
    await page.until(`!${LIB}.innerText.includes("talk.mp4")`);
  }, 30_000);

  test("a picked file that goes says so, its menu goes, and the keyboard stays in the tree", async () => {
    await open();
    await page.eval(`window.hold(["a.mp4", "talk.mp4", "z.mp4"])`);
    await page.until(`${ROWS}.length === 3`);
    const row = `[...${ROWS}].find((r) => r.dataset.key === "footage/talk.mp4")`;
    await page.eval(`${row}.focus(), ${row}.click()`);
    await page.until(`${LIB}.querySelector('button[aria-label="More for talk.mp4"]')`);
    await page.eval(`window.hold(["a.mp4", "z.mp4"])`);
    await page.until(`${ROWS}.length === 2`);
    expect(await page.eval<string>(said)).toBe(
      "This file is gone. It may have been moved, renamed or removed.",
    );
    // On the row that took its place, with nothing picked.
    expect(await page.eval<string>("document.activeElement.dataset.key")).toBe("footage/z.mp4");
    expect(
      await page.eval<number>(`${LIB}.querySelectorAll('[aria-selected="true"]').length`),
    ).toBe(0);
    // Back, it's shown again.
    await page.eval(`window.hold(["a.mp4", "talk.mp4", "z.mp4"])`);
    await page.until(`${LIB}.querySelector('button[aria-label="Play talk.mp4"]')`);
  }, 30_000);
});
