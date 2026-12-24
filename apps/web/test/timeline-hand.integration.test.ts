import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";
import { bar, clips, go, hand, PANEL, pick, q, rows, said, saved, versions } from "./hand-page.ts";

/**
 * Editing by hand where it lost or spoiled a change (#915, #918, #931, #957),
 * in the pinned headless Chrome on the in-page fake server (`?fake`).
 */

const value = (page: Page, name: string) => page.eval<string>(`${hand(name)}.value`);
const box = (page: Page, expression: string) =>
  page.eval<{ x: number; y: number; left: number; width: number }>(`(() => {
    const b = ${expression}.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, left: b.left, width: b.width };
  })()`);
const click = async (page: Page, expression: string) => {
  const at = await box(page, expression);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
};
/** Where the marker is along the Clips row, in %. */
const marker = (page: Page) =>
  page.eval<number>(`parseFloat(${q('[data-row="Clips"] > span.bg-destructive')}.style.left)`);
/** Sends a pointer event of the mouse's id to a clip's handle, `dx` px from its middle. */
const pointer = (page: Page, type: string, dx: number, o: object = {}) =>
  page.eval(`(() => {
    const h = ${q('[data-handle="end"]')};
    const b = h.getBoundingClientRect();
    window.atX ??= b.left + b.width / 2;
    h.dispatchEvent(new PointerEvent("${type}", { pointerId: 1, button: 0, bubbles: true,
      clientX: window.atX + ${dx}, clientY: b.top + b.height / 2, ...${JSON.stringify(o)} }));
  })()`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("editing by hand loses nothing", () => {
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

  const open = async (hash = "#t2", size = { width: 1440, height: 900 }) => {
    const page = await chrome.open("about:blank");
    await page.view(size);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };

  test("a text of two lines keeps them (#915)", async () => {
    const page = await open();
    await rows(page);
    await page.eval(`${q('[data-row="Text"] button')}.click()`);
    await page.until(hand("Words"));
    const start = await versions(page);
    /** A key on the field; false when the field kept the browser from acting on it. */
    const enter = (shift: boolean) =>
      page.eval<boolean>(
        `${hand("Words")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: ${shift}, bubbles: true, cancelable: true }))`,
      );

    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.select()`);
    await page.text("NEW EPISODE\nEvery Friday");
    expect(await enter(true)).toBe(true);
    expect(await versions(page)).toBe(start);
    expect(await enter(false)).toBe(false);
    await saved(page, start);
    expect(await value(page, "Words")).toBe("NEW EPISODE\nEvery Friday");

    // Typed into and left, the line break is still there.
    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.setSelectionRange(99, 99)`);
    await page.text("!");
    await page.eval(`${hand("Words")}.blur()`);
    await saved(page, start + 1);
    expect(await value(page, "Words")).toBe("NEW EPISODE\nEvery Friday!");

    // Focus without typing changes nothing.
    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.blur()`);
    await Bun.sleep(300);
    expect(await versions(page)).toBe(start + 2);

    // A long text scrolls in its field, on a phone too, and pushes nothing off the panel.
    await page.view({ width: 390, height: 844 });
    await page.click("Tabs", "header button");
    await page.until(hand("Words"));
    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.select()`);
    await page.text(`${"unbroken".repeat(30)}\n${"a long line of words ".repeat(20)}`);
    expect(await page.eval<number>(`${hand("Words")}.offsetHeight`)).toBeLessThanOrEqual(112);
    expect(
      await page.eval<boolean>(
        `${PANEL}.scrollWidth > ${PANEL}.clientWidth || document.documentElement.scrollWidth > innerWidth`,
      ),
    ).toBe(false);
  }, 30_000);

  test("a slip or another button on a trim handle trims nothing (#918)", async () => {
    const page = await open();
    await rows(page);
    await pick(page, "Clips", "Why Lisbon");
    const start = await versions(page);
    const drag = async (moves: number[], o: object = {}) => {
      await page.eval("delete window.atX");
      await pointer(page, "pointerdown", 0, o);
      for (const dx of moves) await pointer(page, "pointermove", dx, o);
      await pointer(page, "pointerup", moves.at(-1) ?? 0, o);
    };

    await drag([-2], { pointerType: "pen" });
    await drag([-30], { button: 2 });
    await Bun.sleep(400);
    expect(await versions(page)).toBe(start);

    // A small drag trims, and so does one that goes out and comes back close to where it began.
    await drag([-8], { pointerType: "touch" });
    await saved(page, start);
    const first = Number(await value(page, "Ends at"));
    expect(first).toBeLessThan(61);
    await page.until(`!${hand("Ends at")}.disabled`);
    await drag([-60, -3]);
    await saved(page, start + 1);
    await page.until(`Number(${hand("Ends at")}.value) < ${first}`);
  }, 30_000);

  test("a click before the player has loaded stays (#931)", async () => {
    const page = await open("#t1");
    // The first conversation's own video loads before the listener is there.
    await page.until(`${PANEL}.querySelector("video")?.readyState >= 1`);
    // The click is made as the picture's size arrives, which is before its metadata does.
    await page.eval(`document.addEventListener("resize", () => {
      ${bar("Clips", "Last word")}.click();
      window.clicked = true;
    }, { capture: true, once: true })`);
    await go(page, "Colour pass");
    await page.until("window.clicked");
    await page.until(`${PANEL}.querySelector("video").readyState >= 1`);
    await Bun.sleep(300);
    // The render is 2 s of a 96 s timeline, so the player stops at its end and the marker doesn't.
    expect(await marker(page)).toBeGreaterThan(50);

    // Where the timeline sent this video says nothing about a render of another one.
    const which = `${PANEL}.querySelector('[aria-label="Which video"]')`;
    await page.eval(`${which}.click()`);
    await page.until(`document.querySelector('[role="option"]')`);
    await page.eval(
      `[...document.querySelectorAll('[role="option"]')].find((o) => o.innerText === "Short").click()`,
    );
    await page.click("Add from the library", "#review-panel button");
    const lib = `[...document.querySelectorAll('[role="dialog"]')].find((d) => d.querySelector("[data-group]"))`;
    const add = `${lib}?.querySelector('button[aria-label$="to the timeline"]')`;
    await page.until(add);
    await page.eval(`${add}.click()`);
    await page.until(`${PANEL}.querySelector("video")?.getAttribute("aria-label") === "Preview"
      && ${which}.innerText === "Short" && ${q('[data-row="Clips"] button')}`);
    await page.until(`${PANEL}.querySelector("video").readyState >= 1
      && !${PANEL}.querySelector('[role="progressbar"]')`);
    await page.until(`parseFloat(${q('[data-row="Clips"] > span.bg-destructive')}.style.left) < 1`);
  }, 30_000);

  test("a drag in the picture that a window switch ends is dropped (#957)", async () => {
    const page = await open();
    await rows(page);
    const start = await versions(page);
    // The title shows from 0:01 to 0:06 of the 96 s video.
    const row = await box(page, q('[data-row="Clips"]'));
    await page.mouse("down", row.left + (row.width * 3) / 96, row.y);
    await page.mouse("up", row.left + (row.width * 3) / 96, row.y);
    const title = q('[data-mark="text"][data-id="x1"]');
    await page.until(title);
    const at = await box(page, title);
    await page.mouse("move", at.x, at.y);
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x + 40, at.y + 30);
    await page.eval(`${title}.blur()`);
    await page.mouse("up", at.x + 40, at.y + 30);
    await Bun.sleep(400);
    expect(await versions(page)).toBe(start);
    expect((await box(page, title)).x).toBeCloseTo(at.x, 0);
  }, 30_000);

  test("a button pressed right after typing is made too, by pointer and keyboard (#957)", async () => {
    const page = await open();
    await page.eval("window.slowFake = 300");
    await rows(page);
    await pick(page, "Clips", "Why Lisbon");
    const start = await versions(page);
    const type = async (text: string) => {
      await page.until(`!${hand("Ends at")}.disabled`);
      await page.eval(`${hand("Ends at")}.focus(); ${hand("Ends at")}.select()`);
      await page.text(text);
    };

    await type("50");
    await click(page, hand("Move later"));
    await saved(page, start + 1);
    expect((await clips(page)).slice(1, 3)).toEqual(["The laugh", "Why Lisbon"]);
    expect(await said(page, "Clips", "Why Lisbon")).toContain("to 0:");
    expect(await value(page, "Ends at")).toBe("50");

    // By keyboard: Tab leaves the field, which saves it, and the next button can still be pressed.
    await page.until(`!${hand("Move earlier")}.disabled`);
    await type("49");
    await page.key("Tab");
    await Bun.sleep(100);
    expect(
      await page.eval<string>(
        `document.activeElement.disabled ? "off" : document.activeElement.dataset.hand`,
      ),
    ).toBe("Move earlier");
    await page.eval("document.activeElement.click()");
    // Pressed once, the buttons are off until the change is made, so it isn't made twice (#559).
    await page.until(`${hand("Move earlier")}.disabled`);
    await saved(page, start + 3);
    expect((await clips(page)).slice(1, 3)).toEqual(["Why Lisbon", "The laugh"]);
  }, 30_000);

  test("the press on a mark keeps the focus it gave, as Safari needs (#957)", async () => {
    const page = await open();
    await rows(page);
    // The title shows from 0:01 to 0:06 of the 96 s video.
    const row = await box(page, q('[data-row="Clips"]'));
    await page.mouse("down", row.left + (row.width * 3) / 96, row.y);
    await page.mouse("up", row.left + (row.width * 3) / 96, row.y);
    const title = q('[data-mark="text"][data-id="x1"]');
    await page.until(title);
    await page.eval(`addEventListener("mousedown", (e) => { window.kept = e.defaultPrevented; })`);
    await click(page, title);
    expect(await page.eval<boolean>("window.kept")).toBe(true);
    expect(await page.eval<boolean>(`document.activeElement === ${title}`)).toBe(true);
  }, 30_000);

  test("Split here right after typing doesn't cut the clip as it was (#957)", async () => {
    const page = await open();
    await page.eval("window.slowFake = 300");
    await rows(page);
    await click(page, bar("Clips", "Why Lisbon"));
    await page.until(`${hand("Split here")} && !${hand("Split here")}.disabled`);
    const [start, count] = [await versions(page), (await clips(page)).length];
    await page.eval(`${hand("Starts at")}.focus(); ${hand("Starts at")}.select()`);
    await page.text("14");
    await click(page, hand("Split here"));
    await saved(page, start);
    await Bun.sleep(800);
    expect(await versions(page)).toBe(start + 1);
    expect((await clips(page)).length).toBe(count);
  }, 30_000);

  test("a button stays under the mouse while longer words are saved (#915)", async () => {
    const page = await open("#t2", { width: 1440, height: 1300 });
    await page.eval("window.slowFake = 300");
    await rows(page);
    await page.eval(`${q('[data-row="Text"] button')}.click()`);
    await page.until(hand("Words"));
    const start = await versions(page);
    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.select()`);
    await page.text("One\nTwo\nThree\nFour");
    const at = await box(page, hand("Delete"));
    await page.mouse("down", at.x, at.y);
    await Bun.sleep(80);
    expect(await value(page, "Words")).toBe("One\nTwo\nThree\nFour");
    await page.mouse("up", at.x, at.y);
    await saved(page, start + 1);
  }, 30_000);

  test("the Enter that picks a composed word sends nothing from a number (#915)", async () => {
    const page = await open();
    await rows(page);
    await pick(page, "Clips", "Why Lisbon");
    const start = await versions(page);
    await page.eval(`${hand("Ends at")}.focus(); ${hand("Ends at")}.select()`);
    await page.text("50");
    // As Safari sends it: not composing, key code 229.
    await page.eval(
      `${hand("Ends at")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true }))`,
    );
    await Bun.sleep(400);
    expect(await versions(page)).toBe(start);
  }, 30_000);

  test("focus stays on the panel through two changes in a row (#957)", async () => {
    const page = await open();
    await page.eval("window.slowFake = 300");
    await rows(page);
    await pick(page, "Clips", "Why Lisbon");
    const start = await versions(page);
    await page.eval(`${hand("Ends at")}.focus(); ${hand("Ends at")}.select()`);
    await page.text("50");
    await page.key("Tab");
    await Bun.sleep(100);
    await page.eval("document.activeElement.click()");
    await saved(page, start + 1);
    await Bun.sleep(300);
    // The button it was made from, or what's selected once that button has nothing to do.
    expect(
      await page.eval<boolean>(
        `document.activeElement.dataset.hand === "Move earlier" || document.activeElement.getAttribute("aria-pressed") === "true"`,
      ),
    ).toBe(true);
  }, 30_000);

  test("zooming keeps the moment under the pointer (#957)", async () => {
    const page = await open();
    await rows(page);
    const scroller = `${q("[data-zoom]")}`;
    const zoom = () => page.eval<number>(`Number(${scroller}.dataset.zoom)`);
    /** Turns the wheel with Ctrl held at `x`, and says how far the moment there went, in px. */
    const turn = async (x: number, by: number) => {
      const share = (await box(page, q('[data-row="Clips"]'))).left;
      const before = await box(page, q('[data-row="Clips"]'));
      const at = (x - share) / before.width;
      await page.eval(`(async () => {
        ${scroller}.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: ${by},
          clientX: ${x}, bubbles: true, cancelable: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      const after = await box(page, q('[data-row="Clips"]'));
      return Math.abs(after.left + at * after.width - x);
    };
    const view = await box(page, scroller);
    // Over the row's start and end, past the names on the left.
    const row = await box(page, q('[data-row="Clips"]'));
    for (const x of [row.left + 20, row.left + row.width - 20]) {
      for (let i = 0; i < 5; i++) expect(await turn(x, -100)).toBeLessThan(1);
      expect(await zoom()).toBe(32);
      for (let i = 0; i < 5; i++) expect(await turn(x, 100)).toBeLessThan(1);
      expect(await zoom()).toBe(1);
    }
    // Scrolled along, in and back out.
    await turn(view.x, -100);
    await page.eval(`${scroller}.scrollLeft += 120`);
    expect(await turn(view.x, -50)).toBeLessThan(1);
    expect(await turn(view.x, 50)).toBeLessThan(1);
  }, 30_000);

  test("words refused while the agent starts are still said, and the wait ends with the agent (#1104)", async () => {
    const page = await open();
    await rows(page);
    await page.eval(`${q('[data-row="Text"] button')}.click()`);
    await page.until(hand("Words"));
    const was = await value(page, "Words");
    const panel = () => page.eval<string>(`${PANEL}.innerText`);
    const enter = () =>
      page.eval(
        `${hand("Words")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
      );
    const type = async (words: string) => {
      await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.select()`);
      await page.text(words);
      await enter();
    };
    // One change is kept out, a second waits behind it, and the agent starts before that one goes.
    await page.eval("window.holdEdit = true; window.holdFake = true");
    await type("FIRST");
    await Bun.sleep(100);
    await type("SECOND WORDS");
    await page.type("textarea[placeholder]", "Make it shorter");
    await page.key("Enter");
    await page.until(`${hand("Words")}.disabled`);
    await page.eval("delete window.holdEdit");
    await page.until(`${PANEL}.innerText.includes("Wait for the agent to finish")`);
    await page.until(`${PANEL}.innerText.includes("Not saved: “SECOND WORDS”")`);
    expect(await value(page, "Words")).not.toBe("SECOND WORDS");
    expect(await value(page, "Words")).not.toBe(was);

    await page.eval("delete window.holdFake");
    await page.until(`!${hand("Words")}.disabled`);
    await page.until(`!${PANEL}.innerText.includes("Wait for the agent to finish")`);
    expect(await panel()).toContain("Not saved: “SECOND WORDS”");
    // The next words sent take the old ones' place.
    await type("THIRD");
    await page.until(`!${PANEL}.innerText.includes("Not saved")`);
  }, 30_000);

  test("words typed and then a mark dragged at once: both are saved (#1104)", async () => {
    const page = await open();
    await page.eval("window.slowFake = 300");
    await rows(page);
    const row = await box(page, q('[data-row="Clips"]'));
    await page.mouse("down", row.left + (row.width * 3) / 96, row.y);
    await page.mouse("up", row.left + (row.width * 3) / 96, row.y);
    const title = q('[data-mark="text"][data-id="x1"]');
    await page.until(title);
    await page.eval(`${q('[data-row="Text"] button')}.click()`);
    await page.until(hand("Words"));
    const start = await versions(page);
    await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.select()`);
    await page.text("NEW WORDS");
    await page.eval(`${title}.scrollIntoView({ block: "center" })`);
    const at = await box(page, title);
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x + 20, at.y - 40);
    await page.mouse("up", at.x + 20, at.y - 40);
    await saved(page, start + 1);
    expect(await value(page, "Words")).toBe("NEW WORDS");
    await page.until(title);
    expect((await box(page, title)).y).toBeLessThan(at.y - 20);
  }, 30_000);

  /** The page with the title's words in the panel, and ways to type them and read what's said. */
  const titled = async () => {
    const page = await open();
    await rows(page);
    await page.eval(`${q('[data-row="Text"] button')}.click()`);
    await page.until(hand("Words"));
    return {
      page,
      type: async (words: string) => {
        await page.eval(`${hand("Words")}.focus(); ${hand("Words")}.select()`);
        await page.text(words);
        await page.eval(
          `${hand("Words")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
        );
      },
      says: (text: string) =>
        page.until(`${PANEL}.innerText.includes(${JSON.stringify(text)})`, 5000),
      panel: () => page.eval<string>(`${PANEL}.innerText`),
    };
  };

  test("a drag longer than the save ends where the mouse lets go (#1104)", async () => {
    const { page } = await titled();
    const row = await box(page, q('[data-row="Clips"]'));
    await page.mouse("down", row.left + (row.width * 3) / 96, row.y);
    await page.mouse("up", row.left + (row.width * 3) / 96, row.y);
    const title = q('[data-mark="text"][data-id="x1"]');
    await page.until(title);
    await page.eval(`${q('[data-row="Text"] button')}.click()`);
    await page.until(hand("Words"));
    const start = await versions(page);
    // The draft the save starts never finishes, so the render stays stale with one on its way.
    await page.eval("window.slowFake = 100; window.holdFake = true");
    await page.eval(`${hand("Words")}.focus()`);
    // One letter more, so the title stays the shape it was and its middle says where it went.
    await page.eval(`${hand("Words")}.setSelectionRange(999, 999)`);
    await page.text("!");
    await page.eval(`${title}.scrollIntoView({ block: "center" })`);
    const at = await box(page, title);
    // How far down the picture the title is: the panel may move under it as the words save.
    const down = async () => (await box(page, title)).y - (await box(page, q("[data-picture]"))).y;
    const from = await down();
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x, at.y + 20);
    await saved(page, start);
    await Bun.sleep(300);
    expect(await page.eval<boolean>(`!!${title}`)).toBe(true);
    expect(await versions(page)).toBe(start + 1);
    await page.mouse("move", at.x, at.y + 60);
    await page.mouse("up", at.x, at.y + 60);
    await saved(page, start + 1);
    await page.eval("delete window.holdFake");
    await page.until(title);
    await Bun.sleep(300);
    expect(Math.abs((await down()) - (from + 60))).toBeLessThan(4);
  }, 30_000);

  test("a mark that goes away while it's dragged saves nothing (#1104)", async () => {
    const page = await open();
    await rows(page);
    const row = await box(page, q('[data-row="Clips"]'));
    await page.mouse("down", row.left + (row.width * 3) / 96, row.y);
    await page.mouse("up", row.left + (row.width * 3) / 96, row.y);
    const title = q('[data-mark="text"][data-id="x1"]');
    await page.until(title);
    const start = await versions(page);
    await page.eval(`${title}.scrollIntoView({ block: "center" })`);
    const at = await box(page, title);
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x, at.y - 40);
    // The player moves to a later clip, past the title's end.
    await page.eval(`${bar("Clips", "Why Lisbon")}.click()`);
    await page.until(`!${title}`);
    await page.mouse("up", at.x, at.y - 40);
    await Bun.sleep(500);
    expect(await versions(page)).toBe(start);
  }, 30_000);

  /** A title held by the mouse, moved 40 px up and not let go. */
  const holding = async () => {
    const page = await open();
    await rows(page);
    const row = await box(page, q('[data-row="Clips"]'));
    await page.mouse("down", row.left + (row.width * 3) / 96, row.y);
    await page.mouse("up", row.left + (row.width * 3) / 96, row.y);
    const title = q('[data-mark="text"][data-id="x1"]');
    await page.until(title);
    const start = await versions(page);
    await page.eval(`${title}.scrollIntoView({ block: "center" })`);
    const at = await box(page, title);
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x, at.y - 40);
    await page.until(`${title}.getAttribute("aria-pressed") === "true"`);
    return { page, title, at, start };
  };

  test("Escape during a drag saves nothing, also when the mouse lets go later (#1104)", async () => {
    const { page, at, start } = await holding();
    await page.key("Escape");
    await page.mouse("move", at.x, at.y - 60);
    await page.mouse("up", at.x, at.y - 60);
    await Bun.sleep(500);
    expect(await versions(page)).toBe(start);
  }, 30_000);

  test("an arrow key during a drag saves only where the mouse lets go (#1104)", async () => {
    const { page, at, start } = await holding();
    await page.key("ArrowLeft");
    await Bun.sleep(900);
    expect(await versions(page)).toBe(start);
    await page.mouse("up", at.x, at.y - 40);
    await saved(page, start);
  }, 30_000);

  test("an agent that starts mid-drag is said, and the mark goes back (#1104)", async () => {
    const { page, title, at, start } = await holding();
    await page.eval("window.holdFake = true");
    // Sent without taking the focus, which would drop the drag: as if from another window.
    await page.eval(`(() => {
      const box = document.querySelector("textarea[placeholder]");
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      set.call(box, "Make it shorter");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await page.eval(
      `document.querySelector("textarea[placeholder]").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
    );
    await page.until(`!!document.querySelector('button[title="Wait for the agent to finish."]')`);
    await page.mouse("up", at.x, at.y - 40);
    await page.until(`${PANEL}.innerText.includes("Wait for the agent to finish")`, 5000);
    expect(await versions(page)).toBe(start);
    expect(Math.abs((await box(page, title)).y - at.y)).toBeLessThan(4);
  }, 30_000);

  test("clearing the field keeps the refused words, which were never sent (#1104)", async () => {
    const { page, type, says, panel } = await titled();
    await page.eval("window.refuseEdit = true");
    await type("FIRST");
    await says("Not saved: “FIRST”");
    await page.until(`!${hand("Words")}.disabled`);
    await type(" ");
    await says("A text needs words");
    expect(await panel()).toContain("Not saved: “FIRST”");
  }, 30_000);

  test("words refused while the captions are picked are said when the text is (#1104)", async () => {
    const { page, type, says } = await titled();
    await page.eval("window.holdEdit = true");
    await type("FIRST");
    await page.eval(`${q('[data-row="Captions"] button')}.click()`);
    await page.until(`!${hand("Words")}`);
    await page.eval("window.refuseEdit = true; delete window.holdEdit");
    await says("That change couldn't be saved.");
    await page.eval(`${q('[data-row="Text"] button')}.click()`);
    await says("Not saved: “FIRST”");
  }, 30_000);

  test("an older send's no leaves the newer words, and their save ends it (#1104)", async () => {
    const { page, type, says, panel } = await titled();
    await page.eval("window.slowFake = 500; window.holdEdit = true");
    await type("FIRST");
    await Bun.sleep(100);
    await type("SECOND");
    await page.eval("window.refuseEdit = true; delete window.holdEdit");
    await says("Not saved: “FIRST”");
    expect(await value(page, "Words")).toBe("SECOND");
    await page.until(`!${PANEL}.innerText.includes("Not saved")`, 5000);
    expect(await panel()).not.toContain("Not saved");
    expect(await value(page, "Words")).toBe("SECOND");
  }, 30_000);
});
