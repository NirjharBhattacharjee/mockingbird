import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, dockShows, launch, type Page, sideShows } from "./browser.ts";

/**
 * The shell (#534), in the pinned headless Chrome on the in-page fake server
 * (`?fake`): each edge dragged, nudged with the arrows and put back with a
 * double click, the list folded to a rail, what the dock shows, and all of it
 * kept over a reload. Below 1024 px none of it is there. With
 * MOCKINGBIRD_SHOTS set to a folder, it saves the page with the list folded
 * and the dock open.
 */

const edge = (label: string) =>
  `document.querySelector('[role="separator"][aria-label="${label}"]')`;
const LIST = edge("Resize the list");
const PANEL = edge("Resize the side panel");
const DOCK = edge("Resize the dock");
const width = (page: Page, selector: string) =>
  page.eval<number>(`document.querySelector(${JSON.stringify(selector)}).offsetWidth`);
const height = (page: Page, selector: string) =>
  page.eval<number>(`document.querySelector(${JSON.stringify(selector)}).offsetHeight`);
const centre = (page: Page, expression: string) =>
  page.eval<{ x: number; y: number }>(`(() => {
    const b = ${expression}.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  })()`);

/** Drags what `expression` finds by `dx`, `dy` px, in steps, and lets go. */
async function drag(page: Page, expression: string, dx: number, dy = 0) {
  const at = await centre(page, expression);
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  for (const step of [0.25, 0.5, 0.75, 1]) {
    await page.mouse("move", at.x + dx * step, at.y + dy * step);
  }
  await page.mouse("up", at.x + dx, at.y + dy);
}
const key = (page: Page, on: string, init: string) =>
  page.eval(`${on}.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...${init} }))`);
/** Cmd on a Mac, Ctrl elsewhere, with `letter`. */
const chord = (page: Page, letter: string) =>
  key(
    page,
    "document",
    `(/Mac/.test(navigator.userAgent) ? { metaKey: true } : { ctrlKey: true }), key: "${letter}"`,
  );

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the shell", () => {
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

  // The page before is closed, so a save it still has pending can't write over the next one's.
  let last: Page | undefined;
  /** Opens the fake's second thread with nothing saved, or `saved` as the page's settings. */
  const open = async (size = { width: 1440, height: 900 }, saved = "{}") => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view(size);
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.eval(`localStorage.setItem("mockingbird:prefs", ${JSON.stringify(saved)})`);
    await reload(page);
    return page;
  };
  /** A real reload: going to the same address with its # only scrolls. */
  const reload = async (page: Page) => {
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    await page.until(`document.querySelector('[data-row="Clips"]')`);
  };

  test("each edge drags inside its limits, moves with the arrows and resets on a double click", async () => {
    const page = await open();

    // The list: 288 px, 220 to 480.
    expect(await width(page, "#sidebar")).toBe(288);
    await drag(page, LIST, 100);
    expect(await width(page, "#sidebar")).toBe(388);
    await drag(page, LIST, 400);
    expect(await width(page, "#sidebar")).toBe(480);
    await drag(page, LIST, -600);
    expect(await width(page, "#sidebar")).toBe(220);
    await page.eval(`${LIST}.focus()`);
    await key(page, LIST, `{ key: "ArrowRight" }`);
    expect(await width(page, "#sidebar")).toBe(236);
    expect(await page.eval<string>(`${LIST}.getAttribute("aria-valuenow")`)).toBe("236");
    await page.eval(`${LIST}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    expect(await width(page, "#sidebar")).toBe(288);

    // The side panel: 42% of the main area, 360 px to 70%. Its edge grows it leftwards.
    const area = 1440 - 288;
    expect(await width(page, "#review-panel")).toBeCloseTo(area * 0.42, -1);
    const before = await width(page, "#review-panel");
    await drag(page, PANEL, -100);
    expect(await width(page, "#review-panel")).toBeCloseTo(before + 100, -1);
    await drag(page, PANEL, 1000);
    expect(await width(page, "#review-panel")).toBe(360);
    await drag(page, PANEL, -1000);
    expect(await width(page, "#review-panel")).toBeCloseTo(area * 0.7, -1);
    await page.eval(`${PANEL}.focus()`);
    await key(page, PANEL, `{ key: "ArrowRight" }`);
    expect(await width(page, "#review-panel")).toBeCloseTo(area * 0.7 - 16, -1);
    await page.eval(`${PANEL}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    expect(await width(page, "#review-panel")).toBeCloseTo(area * 0.42, -1);

    // The dock: 320 px, 180 px to 70% of the window, less what the conversation keeps above it
    // (240 px and its 56 px header of the 900 px main area). Its edge grows it upwards. Review,
    // as Colour opens taller.
    await dockShows(page, "Review");
    await page.until(DOCK);
    await page.until(`document.querySelector("#dock").offsetHeight === 320`);
    await drag(page, DOCK, 0, -100);
    expect(await height(page, "#dock")).toBe(420);
    await drag(page, DOCK, 0, -1000);
    expect(await height(page, "#dock")).toBe(604);
    await drag(page, DOCK, 0, 1000);
    expect(await height(page, "#dock")).toBe(180);
    await page.eval(`${DOCK}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    expect(await height(page, "#dock")).toBe(320);
  }, 30_000);

  test("the list folds to a rail, the dock takes what it shows from the side panel, and a reload keeps it all", async () => {
    const page = await open();
    const tabs = () =>
      page.eval<string[]>(
        `[...document.querySelectorAll('#side-tabs [role="tab"]')].map((t) => t.textContent.trim())`,
      );
    const inDock = (selector: string) =>
      page.eval<boolean>(`!!document.querySelector('#dock-panel ${selector}')`);

    // Cmd+B and the button fold and unfold it.
    await chord(page, "b");
    await page.until(`document.querySelector("#sidebar").offsetWidth === 48`);
    expect(await page.eval<boolean>(`!${LIST}`)).toBe(true);
    await page.click("", '[aria-label="Unfold the list"]');
    await page.until(`document.querySelector("#sidebar").offsetWidth === 288`);
    await page.click("", '[aria-label="Fold the list"]');
    await page.until(`document.querySelector("#sidebar").offsetWidth === 48`);

    // The side panel opens on Video and Review. Video in the dock: the player and the timeline
    // go there, and Video leaves the side panel, which shows Review. The dock opened on Colour,
    // which Video sends to the side panel as a tab.
    expect(await tabs()).toEqual(["Video", "Review"]);
    await page.until(`document.querySelector('#review-panel [data-row="Clips"]')`);
    await dockShows(page, "Video");
    await page.until(`document.querySelector('#dock-panel [data-row="Clips"]')`);
    expect(await inDock("video")).toBe(true);
    expect(await tabs()).toEqual(["Review", "Colour"]);
    expect(await page.eval<number>(`document.querySelectorAll("video").length`)).toBe(1);

    const shots = process.env.MOCKINGBIRD_SHOTS;
    if (shots) {
      mkdirSync(shots, { recursive: true });
      await page.shot(join(shots, "shell-rail-dock.png"));
    }

    // Colour in the dock in its place: an empty state, and Video back in the side panel as a
    // tab. The dock stays on Colour.
    await dockShows(page, "Colour");
    expect(await inDock("h3")).toBe(true);
    expect(await tabs()).toEqual(["Review", "Video"]);
    await sideShows(page, "Video");
    await page.until(`document.querySelector('#review-panel [data-row="Clips"]')`);
    expect(await page.eval<string>(`document.querySelector("#dock-menu").textContent.trim()`)).toBe(
      "Colour",
    );
    if (shots) await page.shot(join(shots, "shell-colour.png"));

    // After a reload: still folded, the dock open on Colour, the tabs and the list's width kept.
    await page.click("", '[aria-label="Unfold the list"]');
    await page.until(`document.querySelector("#sidebar").offsetWidth === 288`);
    await drag(page, LIST, 50);
    await page.click("", '[aria-label="Fold the list"]');
    await reload(page);
    await page.until(`document.querySelector("#sidebar").offsetWidth === 48`);
    expect(await page.eval<string>(`document.querySelector("#dock-menu").textContent.trim()`)).toBe(
      "Colour",
    );
    expect(await tabs()).toEqual(["Review", "Video"]);
    await chord(page, "b");
    await page.until(`document.querySelector("#sidebar").offsetWidth === 338`);
    await chord(page, "j");
    await page.until(`document.querySelector("#dock").offsetHeight === 0`);
  }, 30_000);

  test("folding the list or closing the dock leaves the keyboard on the control that undoes it (#559)", async () => {
    const page = await open();
    const on = () =>
      page.eval<string>(
        `document.activeElement.getAttribute("aria-label") ?? document.activeElement.tagName`,
      );
    const press = async (label: string) => {
      // Enter on a focused button is a click on it.
      await page.eval(`(() => {
        const b = document.querySelector('[aria-label="${label}"]');
        b.focus();
        b.click();
      })()`);
      await Bun.sleep(300);
    };
    await press("Fold the list");
    expect(await on()).toBe("Unfold the list");
    await press("Unfold the list");
    expect(await on()).toBe("Fold the list");
    // Cmd+B from a button in the list, which the fold removes.
    await page.eval(`document.querySelector("#sidebar nav button").focus()`);
    await chord(page, "b");
    await Bun.sleep(300);
    expect(await on()).toBe("Unfold the list");
    await chord(page, "b");

    await chord(page, "j");
    await page.until(`document.querySelector('[aria-label="Close the dock"]')`);
    await press("Close the dock");
    expect(await on()).toBe("Dock");
    // A fold from somewhere else leaves the keyboard where it is.
    await page.eval(`document.querySelector("#message").focus()`);
    await chord(page, "b");
    await Bun.sleep(300);
    expect(await page.eval<string>(`document.activeElement.id`)).toBe("message");
  }, 30_000);

  // A narrow main area (1024 px less a 480 px sidebar) and a window short of both least heights too.
  test.each([
    [1200, 700],
    [1024, 700],
    [1200, 450],
  ])(
    "the edges at their limits together still leave the conversation and its message box at %ix%i (#570)",
    async (width, height) => {
      const saved = { layout: { side: 480, review: 0.7, dock: true, dockHeight: 4000 } };
      const page = await open({ width, height }, JSON.stringify(saved));
      await page.until(`document.querySelector("#dock")?.offsetHeight > 0`);
      const column = `document.querySelector("#message").closest(".lg\\\\:row-start-2")`;
      expect(await page.eval<number>(`${column}.offsetWidth`)).toBeGreaterThanOrEqual(320);
      expect(await page.eval<number>(`${column}.offsetHeight`)).toBeGreaterThanOrEqual(240);
      // The message box is whole, above the dock.
      const box = await page.eval<number>(
        `document.querySelector("#message").closest("form").getBoundingClientRect().bottom`,
      );
      expect(box).toBeLessThanOrEqual(
        await page.eval<number>(`document.querySelector("#dock").getBoundingClientRect().top`),
      );
      // A drag can't take them either.
      await drag(page, PANEL, -1000);
      expect(await page.eval<number>(`${column}.offsetWidth`)).toBeGreaterThanOrEqual(320);
      await drag(page, DOCK, 0, -1000);
      expect(await page.eval<number>(`${column}.offsetHeight`)).toBeGreaterThanOrEqual(240);
    },
    30_000,
  );

  /** The panel's width with the window `px` wide: 42% of the main area would be under its 360 px floor. */
  const panelAt = async (px: number) => {
    const page = await open({ width: px, height: 800 });
    expect(
      await page.eval<number>(`document.querySelectorAll('[role="separator"]').length`),
    ).toBeGreaterThan(0);
    return width(page, "#review-panel");
  };

  test("the picked row's bar slides from the row picked before (#620)", async () => {
    const page = await open();
    const rows = `[...document.querySelectorAll("#sidebar li.row")]`;
    const [from, to] = await page.eval<[number, number]>(`(() => {
      const r = ${rows};
      return [r.findIndex((x) => x.dataset.picked === "true"), r.findIndex((x) => x.dataset.picked !== "true")];
    })()`);
    expect(from).toBeGreaterThanOrEqual(0);
    expect(to).toBeGreaterThanOrEqual(0);
    const top = (i: number) => `${rows}[${i}].getBoundingClientRect().top`;
    const gap = await page.eval<number>(`${top(from)} - ${top(to)}`);
    // Its bar starts on the old row and moves home.
    const start = await page.eval<string>(`(async () => {
      ${rows}[${to}].querySelector("button").click();
      for (let i = 0; i < 30; i++) {
        const [a] = document.getAnimations().filter((x) => x.effect?.pseudoElement === "::before");
        if (a) return String(a.effect.getKeyframes()[0].transform);
        await new Promise((r) => requestAnimationFrame(r));
      }
      return "none";
    })()`);
    expect(start).toBe(`translateY(${gap}px) scaleY(1)`);
    await page.until(`${rows}[${to}].dataset.picked === "true"`);
    await page.until(`document.getAnimations().length === 0`);
    const end = await page.eval<string[]>(
      `${rows}.map((x) => getComputedStyle(x, "::before").transform)`,
    );
    expect(end[to]).toBe("matrix(1, 0, 0, 1, 0, 0)");
    expect(end[from]).toBe("matrix(1, 0, 0, 0, 0, 0)");
  }, 30_000);

  test("just over 1024 px the side panel is at least 360 px wide", async () => {
    expect(await panelAt(1025)).toBeGreaterThanOrEqual(360);
  }, 30_000);

  // The pinned Chrome matched Tailwind's `max-lg` (width < 64rem - .001px) at exactly 1024 px, so
  // the panel was hidden while the shell thought the window wide. index.css now defines `max-lg`
  // as the opposite of the JS query.
  test("at exactly 1024 px the side panel is at least 360 px wide", async () => {
    expect(await panelAt(1024)).toBeGreaterThanOrEqual(360);
  }, 30_000);

  test("below 1024 px the page is as it was", async () => {
    const saved = { layout: { rail: true, dock: true, side: 400 } };
    const page = await open({ width: 1000, height: 800 }, JSON.stringify(saved));
    expect(await page.eval<number>(`document.querySelectorAll('[role="separator"]').length`)).toBe(
      0,
    );
    expect(await width(page, "#sidebar")).toBe(288);
    expect(await page.eval<boolean>(`!document.querySelector("#dock")`)).toBe(true);
    await chord(page, "b");
    await Bun.sleep(300);
    expect(await width(page, "#sidebar")).toBe(288);
  }, 30_000);
});
