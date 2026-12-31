import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  allText,
  GIT_WORDS,
  type launch,
  type Page,
  sideShows,
  startChanges,
  versionsIn,
} from "./browser.ts";
import { servePage, shot } from "./serve.ts";

/**
 * Selecting and moving things in the picture itself (#387), in the pinned
 * headless Chrome on the in-page fake server (`?fake`). With
 * MOCKINGBIRD_SHOTS set to a folder, it saves screenshots there: a text
 * selected, an overlay being resized, the dark theme and phone width.
 */

/** The side panel and the dock, whose timeline this is. */
const PANEL = `document.querySelector('#review-panel')?.parentElement`;
const q = (selector: string) => `${PANEL}.querySelector(${JSON.stringify(selector)})`;
/** What the side panel shows, the picked tab only, as a person sees it. */
const panelText = (page: Page) => page.eval<string>(`${PANEL}?.innerText ?? ""`);
/** What the Changes tab shows in What changed and History: picked to be read, then Video picked again. */
const reviewText = async (page: Page) => {
  await sideShows(page, "Changes");
  await page.click("What changed", "#review-panel button");
  let text = await panelText(page);
  await page.click("History", "#review-panel button");
  text += await panelText(page);
  await sideShows(page, "Video");
  return text;
};
const versions = async (page: Page) => {
  await startChanges(page);
  return page.eval<number>(versionsIn(PANEL));
};
const mark = (kind: string, id: string) => q(`[data-mark="${kind}"][data-id="${id}"]`);
const pressed = (page: Page, el: string) =>
  page.eval<string>(`${el}?.getAttribute("aria-pressed") ?? ""`);
const bar = (row: string, label: string) => q(`[data-row="${row}"] button[aria-label^="${label}"]`);
/**
 * Waits for one more version than `before`, and for its preview: until it's made, the picture
 * shown is of the edit before, and nothing in it can be selected (#569).
 */
const saved = async (page: Page, before: number) => {
  await page.until(`${versionsIn(PANEL)} === ${before + 1}`);
  await page.until(
    `!${PANEL}.querySelector('[role="progressbar"]') && ${PANEL}.querySelector("[data-picture]")`,
  );
};
type Box = { x: number; y: number; w: number; h: number };
/** Where an element is on the page, in pixels. */
const rect = (page: Page, el: string) =>
  page.eval<Box>(`(() => {
    const r = ${el}.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  })()`);
/** Where a mark's outline is, as shares of the picture, to three places. */
const placed = (page: Page, el: string) =>
  page.eval<Box>(`(() => {
    const p = ${q("[data-picture]")}.getBoundingClientRect();
    const r = ${el}.firstElementChild.getBoundingClientRect();
    const n = (v) => Math.round(v * 1000) / 1000;
    return {
      x: n((r.left - p.left) / p.width),
      y: n((r.top - p.top) / p.height),
      w: n(r.width / p.width),
      h: n(r.height / p.height),
    };
  })()`);

/**
 * Waits for the versions, the timeline and the picture's marks. The captions are on for the
 * whole of the fake's video, so there's a mark from the start once the render has loaded.
 */
async function loaded(page: Page) {
  await page.until(q('[data-row="Clips"] button'));
  await page.until(q("[data-picture]"));
  return versions(page);
}

/**
 * Moves the player to `seconds` by a click on the clips' row, which is as long as the video's 96 s,
 * and waits for the player to report where it got to and for the page to have drawn that (#1055).
 */
async function seek(page: Page, seconds: number) {
  const row = await rect(page, q('[data-row="Clips"]'));
  const at = { x: row.x + (row.w * seconds) / 96, y: row.y + row.h / 2 };
  await page.eval(`(() => {
    window.__seeked = false;
    document.querySelector("video").addEventListener("seeked",
      () => requestAnimationFrame(() => setTimeout(() => (window.__seeked = true))), { once: true });
  })()`);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
  await page.until("window.__seeked");
}

/** A click of the mouse at an element's middle. */
async function click(page: Page, el: string) {
  const r = await rect(page, el);
  await page.mouse("move", r.x + r.w / 2, r.y + r.h / 2);
  await page.mouse("down", r.x + r.w / 2, r.y + r.h / 2);
  await page.mouse("up", r.x + r.w / 2, r.y + r.h / 2);
}

/** Drags an element by its middle, in two steps as a hand would, and lets go unless told to hold. */
async function drag(page: Page, el: string, dx: number, dy: number, hold = false) {
  const r = await rect(page, el);
  const from = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  await page.mouse("move", from.x, from.y);
  await page.mouse("down", from.x, from.y);
  await page.mouse("move", from.x + dx / 2, from.y + dy / 2);
  await page.mouse("move", from.x + dx, from.y + dy);
  if (!hold) await page.mouse("up", from.x + dx, from.y + dy);
  return { x: from.x + dx, y: from.y + dy };
}

const key = (page: Page, el: string, k: string, shift = false) =>
  page.eval(
    `${el}.dispatchEvent(new KeyboardEvent("keydown", { key: "${k}", shiftKey: ${shift}, bubbles: true }))`,
  );

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("changing the video in the picture", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async (o: { width: number; height: number; dark?: boolean }, hash: string) => {
    const page = await chrome.open("about:blank");
    await page.view(o);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };

  test("a text: selected in the picture, dragged up and down, and let go", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    const start = await loaded(page);
    const title = mark("text", "x1");
    // The title shows from 0:01 to 0:06, so there's nothing of it in the picture at the start.
    expect(await page.eval<boolean>(`!${title}`)).toBe(true);
    await seek(page, 3);
    await page.until(title);
    expect(await page.eval<string>(`${title}.getAttribute("aria-label")`)).toBe(
      "Text in the picture: Ana Duarte, designer",
    );
    expect(await pressed(page, title)).toBe("false");
    // The picture is 16:9 and so is the player here, so the layer is the player's own size.
    const layer = await rect(page, q("[data-picture]"));
    const player = await rect(page, q("video"));
    expect(layer.w).toBeCloseTo(player.w, 0);
    expect(layer.w / layer.h).toBeCloseTo(16 / 9, 1);
    // A band about as wide as the words, in the middle.
    const band = await placed(page, title);
    expect([band.y, band.h]).toEqual([0.2, 0.1]);
    expect(band.x).toBeCloseTo((1 - band.w) / 2, 2);
    expect(band.w).toBeLessThan(0.5);

    // A click selects it: the rows open, its bar is selected too and its controls show.
    await click(page, title);
    await page.until(q('section[aria-label="Text: Ana Duarte, designer"]'));
    expect(await pressed(page, title)).toBe("true");
    expect(await pressed(page, bar("Text", "Ana Duarte, designer"))).toBe("true");
    expect(await panelText(page)).toContain("drag it anywhere in the picture");
    expect(await page.eval<boolean>(`document.activeElement === ${title}`)).toBe(true);
    await page.until(
      `[...${PANEL}.querySelectorAll("img")].filter((i) => i.offsetParent).every((i) => i.complete)`,
    );
    await shot(page, "pick-text-selected");

    // Dragged down and to the side: it goes both ways, and the change comes back as a version.
    const by = Math.round(layer.h * 0.3);
    await drag(page, title, 80, by);
    await saved(page, start);
    expect(await reviewText(page)).toContain("Changed by hand");
    const moved = await placed(page, title);
    expect(moved.x).toBeCloseTo(band.x + 80 / layer.w, 2);
    expect(moved.y).toBeCloseTo(0.2 + by / layer.h, 2);
    expect(await pressed(page, title)).toBe("true");

    // A click that goes nowhere changes nothing, and lets go of the selection.
    await click(page, title);
    await page.until(`${title}.getAttribute("aria-pressed") === "false"`);
    expect(await page.eval<number>(`${q("[data-line]")}.offsetHeight`)).toBe(0);
    expect(await versions(page)).toBe(start + 1);

    // Selected on the timeline, it's selected in the picture, and Escape lets go of it there.
    await page.eval(`${bar("Text", "Ana Duarte, designer")}.click()`);
    await page.until(`${title}?.getAttribute("aria-pressed") === "true"`);
    await page.eval(`${title}.focus()`);
    await key(page, title, "Escape");
    await page.until(`${title}.getAttribute("aria-pressed") === "false"`);
    expect(await pressed(page, bar("Text", "Ana Duarte, designer"))).toBe("false");
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);
  }, 60_000);

  test("a change whose preview waits for another video leaves the marks to be picked", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    const start = await loaded(page);
    const title = mark("text", "x1");
    await seek(page, 3);
    await page.until(title);
    const from = await placed(page, title);
    const waits = `${PANEL}.innerText.includes("Waiting for another video to finish")`;
    const at = (el: string) => page.eval<boolean>(`document.activeElement === ${el}`);
    /** Drags the title, and waits for the change's preview to wait. */
    const change = async (n: number) => {
      await drag(page, title, 0, 20);
      await page.until(`${versionsIn(PANEL)} === ${start + n} && ${waits} && !!${title}`);
    };
    await page.eval("window.busyFake = true");
    await change(1);
    // The wait can be as long as that video takes, so there's a second change before it ends (#1360).
    // Nothing goes away for it, and the arrow keys still move the title.
    await change(2);
    const { h } = await rect(page, q("[data-picture]"));
    expect((await placed(page, title)).y).toBeCloseTo(from.y + 40 / h, 2);
    expect(await at(title)).toBe(true);

    // Being made, it's there in moments, so the marks go until the picture shows them (#569). The
    // keyboard was on one of them: it isn't put on what's being made.
    await page.eval("window.holdFake = true; delete window.busyFake");
    await page.until(`${PANEL}.innerText.includes("Making a preview") && !${title}`);
    expect(await at("document.body")).toBe(true);
    await page.eval("window.busyFake = true; delete window.holdFake");
    await page.until(title);

    // When its turn comes in the middle of a drag, the title stays in hand and the drag is saved.
    await change(3);
    const to = await drag(page, title, 0, 20, true);
    await page.eval("window.holdFake = true; delete window.busyFake");
    await page.until(`${PANEL}.innerText.includes("Making a preview")`);
    expect(await at(title)).toBe(true);
    await page.mouse("up", to.x, to.y);
    await page.until(`${versionsIn(PANEL)} === ${start + 4}`);
    await page.eval("delete window.holdFake");
    await page.until(title);
    expect((await placed(page, title)).y).toBeCloseTo(from.y + 80 / h, 2);
  }, 60_000);

  test("an overlay: moved, resized by its corner, and one that follows isn't marked", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    const start = await loaded(page);
    const tram = mark("overlay", "i1");
    // The clip here is 2 s long, so 24 s is past its end. A player can stop there and not call
    // itself ended, as one did on a Windows runner; the marker stays where it was put (#1055).
    await page.eval(
      `Object.defineProperty(document.querySelector("video"), "ended", { get: () => false }); 0`,
    );
    await seek(page, 24);
    await page.until(tram);
    // The click is one on the picture as it'll stay: the layer the player's size, the overlay drawn.
    // On a loaded Windows runner a click before that landed on nothing (#750).
    await page.until(
      `Math.abs(${q("[data-picture]")}.getBoundingClientRect().width - ${q("video")}.getBoundingClientRect().width) < 1`,
    );
    await page.until(`[...${tram}.querySelectorAll("img")].every((i) => i.complete)`);
    const layer = await rect(page, q("[data-picture]"));
    expect(await placed(page, tram)).toEqual({ x: 0.55, y: 0.1, w: 0.35, h: 0.35 });

    await click(page, tram);
    await page.until(q('section[aria-label="Overlay: Tram on the hill"]'));
    expect(await panelText(page)).toContain("Drag its corner to resize it.");
    const dx = -Math.round(layer.w * 0.2);
    const dy = Math.round(layer.h * 0.1);
    await drag(page, tram, dx, dy);
    await saved(page, start);
    let at = await placed(page, tram);
    expect(at.x).toBeCloseTo(0.55 + dx / layer.w, 2);
    expect(at.y).toBeCloseTo(0.1 + dy / layer.h, 2);
    expect([at.w, at.h]).toEqual([0.35, 0.35]);

    // Its corner dragged in: the outline shows the new size, and letting go makes the change.
    const corner = `${tram}.querySelector("[data-corner]")`;
    const end = await drag(page, corner, -40, -30, true);
    await page.until(`${tram}.firstElementChild.getBoundingClientRect().width < ${0.34 * layer.w}`);
    expect(await versions(page)).toBe(start + 1);
    await shot(page, "pick-overlay-resize");
    await page.mouse("up", end.x, end.y);
    await saved(page, start + 1);
    const small = await placed(page, tram);
    expect([small.x, small.y]).toEqual([at.x, at.y]);
    expect(small.w).toBeCloseTo(0.35 - 40 / layer.w, 2);
    expect(small.h).toBeCloseTo(0.35 - 30 / layer.h, 2);

    // Dragged far past the corner, it stops inside the picture.
    await drag(page, tram, 3000, 3000);
    await saved(page, start + 2);
    at = await placed(page, tram);
    expect(at.x + at.w).toBeCloseTo(1, 2);
    expect(at.y + at.h).toBeCloseTo(1, 2);
    expect(at.x + at.w).toBeLessThanOrEqual(1.001);

    // The name tag follows the speaker, so it isn't where its box says and the picture doesn't
    // mark it. It's selected on the timeline, which says why it can't be moved.
    await seek(page, 34);
    await page.eval(`${bar("Overlays", "Name tag")}.click()`);
    await page.until(q('section[aria-label="Overlay: Name tag"]'));
    expect(await panelText(page)).toContain(
      "It follows something in the picture, so it can't be moved by hand.",
    );
    expect(await page.eval<boolean>(`!${mark("overlay", "i3")}`)).toBe(true);
    expect(await versions(page)).toBe(start + 3);
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);
  }, 60_000);

  test("a video that loads as its tab is away for a moment still has its marks", async () => {
    const page = await chrome.open("about:blank");
    // Its picture's size isn't known until `known` is set, as before its file's start has loaded.
    await page.first(`for (const side of ["videoWidth", "videoHeight"]) {
      const { get } = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, side);
      Object.defineProperty(HTMLVideoElement.prototype, side, { get() { return window.known ? get.call(this) : 0; } });
    }`);
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.querySelector("video")?.readyState >= 1`);
    await page.eval("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
    expect(await page.eval<boolean>(`!!${q("[data-picture]")}`)).toBe(false);
    // Away and back before anything is drawn, so its box is never seen to change size.
    await page.eval(`(() => {
      const v = document.querySelector("video");
      window.known = true;
      v.style.display = "none";
      v.dispatchEvent(new Event("loadedmetadata"));
      v.style.display = "";
    })()`);
    await page.until(q("[data-picture]"), 3000);
  }, 30_000);

  test("past the render's end, the marker stays until the player's own bar moves it", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await loaded(page);
    const tram = mark("overlay", "i1");
    const title = mark("text", "x1");
    await page.eval(
      `Object.defineProperty(document.querySelector("video"), "ended", { get: () => false }); 0`,
    );
    await seek(page, 24);
    await page.until(tram);
    // As the player's bar does it: the title shows from 1 s to 6 s, and not at 0.3 s.
    const bar = (seconds: number) =>
      page.eval(`document.querySelector("video").currentTime = ${seconds}`);
    await bar(1);
    await page.until(`${title} && !${tram}`);
    await bar(0.3);
    await page.until(`!${title} && !${tram}`);
  }, 30_000);

  test("the captions: picked at the picture's foot, dragged, and nudged by the keys", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    const start = await loaded(page);
    const captions = mark("captions", "captions");
    await page.until(captions);
    expect(await page.eval<string>(`${captions}.getAttribute("aria-label")`)).toBe(
      "Captions in the picture",
    );
    // They sit low, and nothing covers them there: a click a few pixels over their foot is theirs.
    const box = await rect(page, captions);
    const foot = { x: box.x + box.w / 2, y: box.y + box.h - 4 };
    const video = await rect(page, q("video"));
    expect(foot.y).toBeGreaterThan(video.y + video.h - 40);
    expect(
      await page.eval<boolean>(
        `document.elementFromPoint(${foot.x}, ${foot.y}).closest("[data-mark]") === ${captions}`,
      ),
    ).toBe(true);
    // The layer itself never takes a click: in the middle of the picture it's the player's too.
    expect(
      await page.eval<string>(
        `document.elementFromPoint(${video.x + video.w / 2}, ${video.y + video.h / 2}).tagName`,
      ),
    ).toBe("VIDEO");

    await page.mouse("down", foot.x, foot.y);
    await page.mouse("up", foot.x, foot.y);
    await page.until(q('section[aria-label="Captions"]'));
    expect(await panelText(page)).toContain("drag them up or down in the picture");
    expect(await pressed(page, captions)).toBe("true");
    // The click was the captions' alone.
    expect(await page.eval<boolean>(`${q("video")}.paused`)).toBe(true);

    const layer = await rect(page, q("[data-picture]"));
    const up = -Math.round(layer.h * 0.3);
    await drag(page, captions, 50, up);
    await saved(page, start);
    expect(await reviewText(page)).toContain("Moved the captions.");
    const moved = await placed(page, captions);
    expect(moved.y).toBeCloseTo(0.82 + up / layer.h, 2);

    // Three presses of the up arrow: the outline follows each, and one change is made once they stop.
    await page.eval(`${captions}.focus()`);
    for (let n = 0; n < 3; n++) await key(page, captions, "ArrowUp");
    await key(page, captions, "ArrowLeft");
    expect((await placed(page, captions)).y).toBeCloseTo(moved.y - 0.03, 3);
    expect(await versions(page)).toBe(start + 1);
    await saved(page, start + 1);
    expect((await placed(page, captions)).y).toBeCloseTo(moved.y - 0.03, 3);
    expect(await versions(page)).toBe(start + 2);

    // Leaving it makes the change at once.
    await key(page, captions, "ArrowDown");
    await page.eval(`${captions}.blur()`);
    await saved(page, start + 2);
    expect((await placed(page, captions)).y).toBeCloseTo(moved.y - 0.02, 3);
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);
  }, 60_000);

  test("locked while the agent works, and the same in the dark", async () => {
    // t1's agent is in the middle of a turn, with a question waiting.
    const page = await open({ width: 1440, height: 900 }, "#t1");
    const start = await loaded(page);
    const title = mark("text", "x1");
    await seek(page, 3);
    await page.until(title);
    const was = await placed(page, title);
    // It can still be selected, as a bar on the timeline can, and nothing about it changes.
    await click(page, title);
    await page.until(q('section[aria-label="Text: Ana Duarte, designer"]'));
    expect(await panelText(page)).toContain("The agent is working on the video.");
    expect(await page.eval<string>(`getComputedStyle(${title}).cursor`)).toBe("not-allowed");
    const end = await drag(page, title, 0, 80, true);
    expect(await placed(page, title)).toEqual(was);
    await page.mouse("up", end.x, end.y);
    await page.eval(`${title}.focus()`);
    await key(page, title, "ArrowDown");
    await Bun.sleep(900);
    expect(await versions(page)).toBe(start);
    expect(await placed(page, title)).toEqual(was);
    expect(await pressed(page, title)).toBe("true");

    const dark = await open({ width: 1440, height: 900, dark: true }, "#t2");
    await loaded(dark);
    await seek(dark, 24);
    await dark.until(mark("overlay", "i1"));
    await click(dark, mark("overlay", "i1"));
    await dark.until(q('section[aria-label="Overlay: Tram on the hill"]'));
    await dark.until(
      `[...${PANEL}.querySelectorAll("img")].filter((i) => i.offsetParent).every((i) => i.complete)`,
    );
    await shot(dark, "pick-dark");
  }, 30_000);

  test("at phone width: a finger can take hold of each, and nothing scrolls sideways", async () => {
    const page = await open({ width: 390, height: 844 }, "#t2");
    await page.click("Tabs", "header button");
    const start = await loaded(page);
    const tram = mark("overlay", "i1");
    await seek(page, 24);
    await page.until(tram);
    const wide = `document.documentElement.scrollWidth > window.innerWidth || ${PANEL}.scrollWidth > ${PANEL}.clientWidth`;
    expect(await page.eval<boolean>(wide)).toBe(false);
    // The picture is small here, and each mark is still at least a finger across and tall.
    const sizes = await page.eval<number[]>(
      `[...${PANEL}.querySelectorAll("[data-mark], [data-corner]")].flatMap((m) => { const r = m.getBoundingClientRect(); return [r.width, r.height]; })`,
    );
    expect(sizes).toHaveLength(6);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(40);

    // A finger swiping over something that isn't selected moves nothing; a tap selects it.
    const swipe = (type: string, y: number) =>
      page.eval(
        `${tram}.dispatchEvent(new PointerEvent("${type}", { pointerType: "touch", pointerId: 7, button: 0, clientX: 200, clientY: ${y}, bubbles: true }))`,
      );
    const was = await placed(page, tram);
    await swipe("pointerdown", 100);
    await swipe("pointermove", 160);
    expect(await placed(page, tram)).toEqual(was);
    await swipe("pointerup", 160);
    expect(await pressed(page, tram)).toBe("false");
    await click(page, tram);
    await page.until(q('section[aria-label="Overlay: Tram on the hill"]'));
    await page.until(
      `[...${PANEL}.querySelectorAll("img")].filter((i) => i.offsetParent).every((i) => i.complete)`,
    );
    await shot(page, "pick-phone");

    await drag(page, tram, -60, 20);
    await saved(page, start);
    expect((await placed(page, tram)).x).toBeLessThan(was.x);
    expect(await page.eval<boolean>(wide)).toBe(false);
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);
  }, 30_000);
});
