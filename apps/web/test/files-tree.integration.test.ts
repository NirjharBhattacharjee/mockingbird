import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type launch, type Page, showOnly, sideShows } from "./browser.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The library as a tree of files in the side panel, on the in-page fake server
 * in the pinned headless Chrome: its keys, its search, its preview, how it
 * fits a narrow panel, and a long list.
 */

const TAB = `document.querySelector('#review-panel [role="tabpanel"]:not([hidden])')`;
const TREE = `${TAB}.querySelector('[role="tree"]')`;
const DETAIL = `${TAB}.querySelector('[aria-label="Picked file"]')`;
const SEARCH = `${TAB}.querySelector('input[type="search"]')`;
const VIEWER = `document.querySelector('[role="dialog"]')`;
const INTERVIEW = "footage/interview.mov";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the file tree (integration)", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async (o: { width: number; height: number; dark?: boolean; panel?: number }) => {
    const page = await chrome.open("about:blank");
    await page.view(o);
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    if (o.width < 1024) await page.click("Tabs", "header button");
    await sideShows(page, "Files");
    if (o.panel) {
      // Held to the width asked for, whatever the panel's own least is.
      await page.eval(
        `(() => { const s = document.querySelector("#review-panel").style; s.width = s.maxWidth = s.minWidth = "${o.panel}px"; })()`,
      );
    }
    await page.until(TREE);
    return page;
  };
  /** Presses a key where the keyboard is. page.key has no up, down, Home or End. */
  const press = async (page: Page, ...keys: string[]) => {
    for (const key of keys) {
      await page.eval(
        `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", bubbles: true, cancelable: true }))`,
      );
      await page.eval("new Promise((r) => requestAnimationFrame(() => r()))");
    }
  };
  const on = (page: Page) => page.eval<string>("document.activeElement.dataset.key");
  const picked = (page: Page) =>
    page.eval<string[]>(
      `[...${TREE}.querySelectorAll('[aria-selected="true"]')].map((r) => r.dataset.key)`,
    );
  const row = (key: string) => `${TREE}.querySelector('[data-key="${key}"]')`;
  const click = async (page: Page, key: string) => {
    await page.eval(`${row(key)}.focus(), ${row(key)}.click()`);
    await page.eval("new Promise((r) => requestAnimationFrame(() => r()))");
  };
  const groups = (page: Page) =>
    page.eval<string[]>(
      `[...${TREE}.querySelectorAll("[data-group]")].map((g) => g.dataset.group + " " + g.querySelector("[data-count]").textContent)`,
    );

  test("the tree has its groups and counts, Footage open, and only a screen reader's heading", async () => {
    const page = await open({ width: 1440, height: 900 });
    expect(await groups(page)).toEqual([
      "Footage 4",
      "Pictures 2",
      "Music 2",
      "Fonts 2",
      "Finished videos 2",
    ]);
    const roles = await page.eval<unknown[]>(
      `[...${TREE}.querySelectorAll('[role="treeitem"]')].map((r) => [r.ariaLevel, r.ariaExpanded, r.ariaSelected].join())`,
    );
    expect(roles).toEqual(["1,true,", ...Array(4).fill("2,,false"), ...Array(4).fill("1,false,")]);
    const heading = await page.eval<{ text: string; w: number }>(
      `(() => { const h = ${TAB}.querySelector("h2"); return { text: h.textContent, w: h.getBoundingClientRect().width }; })()`,
    );
    expect(heading).toEqual({ text: "Files of Lisbon interview", w: 1 });
    // At the right end, how long it plays, or its size.
    expect(await page.eval<string>(`${row(INTERVIEW)}.innerText`)).toMatch(/1:10:00$/);
    // A sound has an icon in the place of a picture.
    expect(await page.eval<boolean>(`!!${row("footage/voiceover.wav")}.querySelector("svg")`)).toBe(
      true,
    );
    expect(await page.eval<boolean>(`!!${row("footage/voiceover.wav")}.querySelector("img")`)).toBe(
      false,
    );
  }, 30_000);

  test("the arrows, Home, End and Enter work the tree, which is one tab stop", async () => {
    const page = await open({ width: 1440, height: 900 });
    const stops = `[...${TREE}.querySelectorAll('[tabindex="0"]')].map((r) => r.dataset.key)`;
    expect(await page.eval<string[]>(stops)).toEqual(["footage"]);
    await page.eval(`${row("footage")}.focus()`);
    await press(page, "ArrowRight");
    expect([await on(page), ...(await picked(page))]).toEqual([INTERVIEW, INTERVIEW]);
    expect(await page.eval<string>(`${DETAIL}.innerText`)).toContain("interview.mov");
    await press(page, "ArrowDown");
    const TRAM = "footage/tram on the hill.mp4";
    expect([await on(page), ...(await picked(page))]).toEqual([TRAM, TRAM]);
    expect(await page.eval<string[]>(stops)).toEqual([TRAM]);
    await press(page, "ArrowUp");
    expect(await on(page)).toBe(INTERVIEW);
    // Left goes to the group and then shuts it; what's picked still shows.
    await press(page, "ArrowLeft");
    expect(await on(page)).toBe("footage");
    await press(page, "ArrowLeft");
    expect(await page.eval<string>(`${row("footage")}.ariaExpanded`)).toBe("false");
    expect(await page.eval<string>(`${DETAIL}.innerText`)).toContain("interview.mov");
    await press(page, "End");
    expect(await on(page)).toBe("finished");
    await press(page, "Enter", "End");
    expect(await on(page)).toStartWith("finished/");
    await press(page, "Home");
    expect(await on(page)).toBe("footage");
    // Enter opens a file full size, and the keyboard comes back to it.
    await press(page, "Enter", "ArrowRight", "Enter");
    await page.until(`${VIEWER}?.querySelector("video")`);
    await page.key("Escape");
    await page.until(`!${VIEWER}`);
    await page.until(`document.activeElement.dataset.key === "${INTERVIEW}"`);
    // S splits a clip and the arrows step a frame elsewhere on the page: not from here.
    const kept = await page.eval<boolean>(
      `["s", "ArrowLeft", " "].every((key) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }); document.activeElement.dispatchEvent(e); return e.defaultPrevented; })`,
    );
    expect(kept).toBe(true);
  }, 30_000);

  test("the search opens groups with matches, hides the rest, and is cleared by Escape or its button", async () => {
    const page = await open({ width: 1440, height: 900 });
    await page.eval(`${SEARCH}.focus()`);
    await page.text("PIANO");
    await page.until(`${TREE}.querySelectorAll("[data-group]").length === 1`);
    expect(await groups(page)).toEqual(["Music 1"]);
    expect(await page.eval<boolean>(`!!${row("music/soft piano.mp3")}`)).toBe(true);
    // A group can still be shut while searching.
    await page.eval(`${row("music")}.focus()`);
    await press(page, "ArrowLeft");
    expect(await page.eval<string>(`${row("music")}.ariaExpanded`)).toBe("false");
    await page.eval(`${SEARCH}.focus()`);
    await page.key("Escape");
    await page.until(`${TREE}?.querySelectorAll("[data-group]").length === 5`);
    // As it was before: Music shut, Footage open.
    expect(await page.eval<string>(`${row("music")}.ariaExpanded`)).toBe("false");
    expect(await page.eval<string>(`${row("footage")}.ariaExpanded`)).toBe("true");

    await page.text("zebra");
    await page.until(`!${TREE}`);
    expect(
      await page.eval<string>(`${TAB}.querySelector('[role="status"]:not(.sr-only)').innerText`),
    ).toBe("No files match.");
    await shot(page, "files-no-match");
    await page.click("Clear the search", "#review-panel button");
    await page.until(TREE);
    expect(
      await page.eval<boolean>(`document.activeElement === ${SEARCH} && ${SEARCH}.value === ""`),
    ).toBe(true);
  }, 30_000);

  test("in the dialog, Escape clears the search first and closes the library next", async () => {
    const page = await open({ width: 1440, height: 900 });
    // Another project's files open over the page; the open one's are in the tab.
    await showOnly(page, "Podcast episode 12");
    await page.click("", 'nav button[aria-label="Files of Podcast episode 12"]');
    const field = `${VIEWER}?.querySelector('input[type="search"]')`;
    await page.until(field);
    await page.eval(`${field}.focus()`);
    await page.text("tram");
    await page.key("Escape");
    await page.until(`${field}.value === ""`);
    expect(await page.eval<boolean>(`!!${VIEWER}`)).toBe(true);
    await page.key("Escape");
    await page.until(`!${VIEWER}`);
  }, 30_000);

  test("each kind has its preview: a font in itself, a sound's player, a finished video to save", async () => {
    const page = await open({ width: 1440, height: 900 });
    // A screen reader presses the item itself, not the words in it.
    for (const g of ["fonts", "music", "finished"]) {
      await click(page, g);
      expect(await page.eval<string>(`${row(g)}.ariaExpanded`)).toBe("true");
    }
    await click(page, "fonts/Inter-Bold.ttf");
    expect(
      await page.eval<string>(`${DETAIL}.querySelector("[style]").style.fontFamily`),
    ).toStartWith("library-font");
    expect(await page.eval<string>(`${DETAIL}.innerText`)).toContain("Aa Bb Cc 123");
    await click(page, "music/soft piano.mp3");
    expect(
      await page.eval<boolean>(
        `!!${DETAIL}.querySelector('audio[aria-label="Play soft piano.mp3"]')`,
      ),
    ).toBe(true);
    // Out of sight it's paused, as the video is, and it's still there on the way back.
    await page.eval(
      `(() => { window.sound = ${DETAIL}.querySelector("audio"); sound.pause = () => { window.hushed = true; }; })()`,
    );
    await sideShows(page, "Video");
    await page.until("window.hushed");
    await sideShows(page, "Files");
    expect(await page.eval<boolean>(`sound === ${DETAIL}.querySelector("audio")`)).toBe(true);
    await page.eval(`${TREE}.querySelector('[data-key^="finished/"]').click()`);
    await page.until(`${DETAIL}.querySelector('a[download]')`);
    const seen = await page.eval<string>(`${DETAIL}.innerText`);
    expect(seen).toContain("Interview");
    expect(seen).toMatch(/94 MB · .*\d:\d\d.* · Short for Instagram/);
    expect(await page.eval<boolean>(`!!${DETAIL}.querySelector('[aria-label^="More for"]')`)).toBe(
      false,
    );
  }, 30_000);

  /** Removes the picked file `name` through its menu, opened with a real press. */
  const remove = async (page: Page, name: string) => {
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const r = ${DETAIL}.querySelector('button[aria-label="More for ${name}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    await page.click("Remove", '[role="menuitem"]');
    await page.until(VIEWER);
    await page.click("Remove", '[role="dialog"] button');
    await page.until(`!${VIEWER}`);
  };

  test("a removed file leaves the keyboard on the row after it, or with no rows left on Clear the search", async () => {
    const page = await open({ width: 1440, height: 900 });
    await click(page, "pictures");
    await click(page, "pictures/logo.png");
    // The group above it is shut, so it has moved up, and the keyboard is elsewhere.
    await click(page, "footage");
    await remove(page, "logo.png");
    await page.until(`document.activeElement.dataset.key === "pictures/map of the city.jpg"`);

    await page.eval(`${SEARCH}.focus()`);
    await page.text("piano");
    await page.until(row("music/soft piano.mp3"));
    await click(page, "music/soft piano.mp3");
    await remove(page, "soft piano.mp3");
    await page.until(`!${TREE}`);
    await page.until(`document.activeElement.innerText === "Clear the search"`);
  }, 30_000);

  test("a file added to a shut group shows, its search let go", async () => {
    const page = await open({ width: 1440, height: 900 });
    await page.eval(`${SEARCH}.focus()`);
    await page.text("tram");
    await page.eval(`(() => {
      const files = new DataTransfer();
      files.items.add(new File(["x"], "evening.mp3"));
      const input = ${TAB}.querySelector('input[type="file"]');
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await page.until(`${row("music/evening.mp3")}`);
    expect(await page.eval<string>(`${SEARCH}.value`)).toBe("");
  }, 30_000);

  test("it fits 360, 484 and a wide panel: the preview stacks, sits beside its words, then beside the tree", async () => {
    for (const dark of [false, true]) {
      const look = dark ? "dark" : "light";
      for (const width of [360, 484]) {
        const page = await open({ width: 1440, height: 900, dark, panel: width });
        await click(page, INTERVIEW);
        await page.until(`[...${TAB}.querySelectorAll("img")].every((i) => i.complete)`);
        const at = await page.eval<{ under: boolean; inside: boolean }>(`(() => {
          const pic = ${DETAIL}.querySelector("button").getBoundingClientRect();
          const words = ${DETAIL}.querySelector("p").getBoundingClientRect();
          const all = [...${TAB}.querySelectorAll("button, input, [data-file]")].filter((e) => e.checkVisibility());
          const edge = ${TAB}.getBoundingClientRect().right;
          return { under: words.top >= pic.bottom, inside: all.every((e) => e.getBoundingClientRect().right <= edge) };
        })()`);
        expect(at).toEqual({ under: width < 420, inside: true });
        await shot(page, `files-${width}-${look}`);
        await page.close();
      }
      const page = await open({ width: 1440, height: 900, dark });
      const fill = `document.querySelector('#review-panel [aria-label="Fill the window"]').click()`;
      await page.eval(fill);
      await click(page, INTERVIEW);
      await page.until(`${TAB}.getBoundingClientRect().width > 900`);
      const beside = await page.eval<boolean>(
        `${DETAIL}.getBoundingClientRect().left >= ${TREE}.getBoundingClientRect().right`,
      );
      expect(beside).toBe(true);
      await shot(page, `files-1440-${look}`);
      // The page remembers it, for every test after this one.
      await page.eval(fill);
      await page.until(`${TAB}.getBoundingClientRect().width < 900`);
      await page.close();
    }
  }, 60_000);

  test("a sound's player and its button fit every width, and a short panel keeps rows of the tree", async () => {
    const page = await open({ width: 1440, height: 900, panel: 360 });
    for (const panel of [360, 400, 421, 434, 459, 460, 484]) {
      await page.eval(
        `(() => { const s = document.querySelector("#review-panel").style; s.width = s.maxWidth = s.minWidth = "${panel}px"; })()`,
      );
      await click(page, "footage/voiceover.wav");
      const over = await page.eval<number>(`${DETAIL}.scrollWidth - ${DETAIL}.clientWidth`);
      expect({ panel, over }).toEqual({ panel, over: 0 });
      // The picture's button has the picture's shape, with no bars beside it.
      await click(page, INTERVIEW);
      const shape = await page.eval<number>(
        `(() => { const r = ${DETAIL}.querySelector("button").getBoundingClientRect(); return r.width / r.height; })()`,
      );
      expect(shape).toBeCloseTo(16 / 9, 1);
    }
    // As short as the panel is over the open bottom pane.
    await page.eval(
      `(() => { document.querySelector("#review-panel").style.width = document.querySelector("#review-panel").style.maxWidth = document.querySelector("#review-panel").style.minWidth = "360px"; ${TAB}.style.flex = "none"; ${TAB}.style.height = "500px"; })()`,
    );
    const rows = await page.eval<number>(
      `${TREE}.parentElement.clientHeight / ${row(INTERVIEW)}.getBoundingClientRect().height`,
    );
    console.log(`360 by 500 px: ${rows.toFixed(1)} rows of the tree in sight`);
    expect(rows).toBeGreaterThan(5.5);
    await shot(page, "files-360-short");
  }, 30_000);

  test("on a phone every control is a finger's height", async () => {
    const page = await open({ width: 390, height: 844 });
    await click(page, INTERVIEW);
    const small = await page.eval<string[]>(
      `[...${TAB}.querySelectorAll("button, input[type=search], [data-file], .row")].filter((b) => b.checkVisibility() && b.getBoundingClientRect().height < 40).map((b) => b.outerHTML.slice(0, 120))`,
    );
    expect(small).toEqual([]);
    await shot(page, "files-phone");
  }, 30_000);

  test("200 more files: the arrows keep the row in sight and each press is drawn in a frame or two", async () => {
    const page = await chrome.open("about:blank");
    await page.first("window.manyFake = 200");
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await sideShows(page, "Files");
    await page.until(`${TREE}?.querySelectorAll("[data-file]").length === 204`);
    // Pictures out of sight wait until they're scrolled to.
    expect(
      await page.eval<number>(`${TREE}.querySelectorAll('img:not([loading="lazy"])').length`),
    ).toBe(0);
    await page.eval(`${row(INTERVIEW)}.focus()`);
    const took = await page.eval<number[]>(`(async () => {
      const took = [];
      for (let n = 0; n < 100; n++) {
        const from = performance.now();
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        // The page draws the change right after the event, not in it.
        await new Promise((r) => setTimeout(r));
        document.body.getBoundingClientRect();
        took.push(performance.now() - from);
        await new Promise((r) => requestAnimationFrame(r));
      }
      return took.sort((a, b) => a - b);
    })()`);
    console.log(
      `200 files: a press takes ${took[50]?.toFixed(1)} ms, at worst ${took[99]?.toFixed(1)} ms`,
    );
    expect(took[50]).toBeLessThan(33);
    const seen = await page.eval<boolean>(`(() => {
      const r = document.activeElement.getBoundingClientRect();
      const box = ${TREE}.parentElement.getBoundingClientRect();
      return r.top >= box.top && r.bottom <= box.bottom;
    })()`);
    expect(seen).toBe(true);
    await shot(page, "files-200");
  }, 60_000);
});
