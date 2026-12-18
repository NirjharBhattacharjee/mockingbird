import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, dockShows, launch, type Page, saveGrade, sideShows } from "./browser.ts";
import { pick, press, q } from "./hand-page.ts";

/**
 * What's going on in a tab carries on when the tab goes out of sight or
 * moves (#675), in the pinned headless Chrome on the in-page fake server
 * (`?fake`): a grade save answered while Colour is closed, and a batch of
 * files coming into the library while Library moves from the dock to the
 * side panel.
 */

const STATUS = `document.querySelector("#dock [role=status]")?.textContent ?? ""`;
/** The draft of clip c1 of the Interview video, as the tab keeps it. */
const draft = (page: Page) =>
  page.eval<{ sent?: unknown } | null>(
    `JSON.parse(sessionStorage.getItem("mockingbird:grade:t2") ?? "{}")["Interview\\nc1"] ?? null`,
  );

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a tab moved mid-change (#675)", () => {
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

  const open = async () => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1600, height: 1000 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };

  /** Moves the exposure up on Colour in the dock, and saves it, held out until `release`. */
  const heldSave = async (page: Page) => {
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
    await page.until(`!document.querySelector("#dock [role=status]")`);
    await page.eval(`document.querySelector('[role="slider"][aria-label="Exposure"]').focus()`);
    for (const type of ["keydown", "keyup"]) {
      await page.eval(
        `document.activeElement.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, key: "ArrowRight", shiftKey: true }))`,
      );
    }
    await page.eval("window.holdEdit = true");
    await saveGrade(page);
    await page.until(`(${STATUS}).includes("Saving")`);
    // Colour goes out of sight while its save is out.
    await dockShows(page, "Review");
  };

  /** Another change by hand, made from the side panel's timeline. */
  const handEdit = async (page: Page) => {
    await sideShows(page, "Video");
    await page.until(q('[data-row="Clips"] button'));
    await pick(page, "Clips", "Why Lisbon");
    await press(page, "Move later");
  };

  test("a grade save refused while Colour is closed stays refused after a later change lands", async () => {
    const page = await open();
    await heldSave(page);
    await page.eval("window.refuseEdit = true; delete window.holdEdit");
    await page.until(`!window.refuseEdit`);
    await handEdit(page);
    await page.until(
      `document.querySelectorAll('[data-row="Clips"] button')[2]?.title === "Why Lisbon"`,
    );
    await dockShows(page, "Colour");
    await page.until(`(${STATUS}).includes("Unsaved")`);
    // Still waiting to be saved, and no longer waiting on the save that was refused.
    expect((await draft(page))?.sent).toBeUndefined();
  }, 60_000);

  test("a grade save that lands while Colour is closed shows as saved after a later change is refused", async () => {
    const page = await open();
    await heldSave(page);
    await page.eval("delete window.holdEdit");
    // The save is answered before the next change goes.
    await Bun.sleep(1_000);
    await page.eval("window.refuseEdit = true");
    await handEdit(page);
    await page.until(`!window.refuseEdit`);
    await dockShows(page, "Colour");
    await page.until(`(${STATUS}).includes("Saved")`);
    expect(await draft(page)).toBeNull();
  }, 60_000);

  test("files coming into Library keep their progress and refusals when it moves to the side panel", async () => {
    const page = await open();
    await dockShows(page, "Library");
    await page.until(`document.querySelector("#dock [data-group]")`);
    // Two files, held on their way in, picked as the browser's picker would.
    await page.eval("window.holdFake = true");
    await page.eval(`(() => {
      const files = new DataTransfer();
      for (const name of ["beach.mp4", "notes.txt"]) files.items.add(new File(["x"], name));
      const input = document.querySelector('#dock input[type="file"]');
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await page.until(`document.querySelector('#dock [role="progressbar"]')`);
    await sideShows(page, "Library");
    const side = `document.querySelector('#review-panel [role="tabpanel"]:not([hidden])')`;
    await page.until(`${side}?.querySelector('[role="progressbar"]')`);
    expect(await page.eval<string>(`${side}.innerText`)).toContain("Adding 1 of 2");
    await page.eval("delete window.holdFake");
    await page.until(`!${side}.querySelector('[role="progressbar"]')`);
    await page.until(`${side}.querySelector('[role="alert"]')`);
    expect(await page.eval<string>(`${side}.querySelector('[role="alert"]').innerText`)).toBe(
      "mockingbird can't use notes.txt. It takes video, sound, pictures and fonts.",
    );
  }, 60_000);
});
