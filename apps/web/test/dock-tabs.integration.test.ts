import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dockShows, type launch, type Page, sideShows } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The dock's one row of tabs, the timeline and the grading pages, in the
 * pinned headless Chrome on the in-page fake server: the row fits at its
 * narrowest, the arrows go through the tabs, a grading page brings up the
 * player, Ctrl+scroll zooms the timeline, and the keys step and split. And the
 * side panel's versions: the wipe's handle follows a drag and the arrow keys.
 * With MOCKINGBIRD_SHOTS set to a folder, it saves each tab's page.
 */

const centre = (page: Page, expression: string) =>
  page.eval<{ x: number; y: number }>(`(() => {
    const b = ${expression}.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  })()`);
const keydown = (page: Page, on: string, init: string) =>
  page.eval(
    `${on}.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...${init} }))`,
  );
const clips = (page: Page) =>
  page.eval<number>(
    `document.querySelectorAll('#dock-panel [data-row="Clips"] [data-bar]').length`,
  );

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the dock's tabs", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  // The page before is closed, so a save it still has pending can't write over the next one's.
  let last: Page | undefined;
  /** The fake's second thread, with `layout` as what was saved of it. */
  const open = async (layout: object = {}, size = { width: 1440, height: 900 }) => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view(size);
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    const saved = JSON.stringify({ layout });
    await page.eval(`localStorage.setItem("mockingbird:prefs", ${JSON.stringify(saved)})`);
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    return page;
  };
  const shot = async (page: Page, name: string) => {
    const dir = process.env.MOCKINGBIRD_SHOTS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.shot(join(dir, name));
  };

  const TAB = `document.querySelector('#dock [role="tab"][aria-selected="true"]')`;
  const tab = (page: Page) => page.eval<string>(`${TAB}?.dataset.view ?? ""`);
  const side = (page: Page) =>
    page.eval<string>(
      `document.querySelector('#side-tabs [aria-selected="true"]')?.firstChild.textContent ?? ""`,
    );
  /** What in the dock's row is cut off, past its edges or over something beside it. */
  const cramped = (page: Page) =>
    page.eval<string[]>(`(() => {
      const row = document.querySelector("#dock-panel > header");
      const edge = row.getBoundingClientRect();
      const name = (b) => b.getAttribute("aria-label") || b.textContent;
      // A button's words past its own edges, but those only a screen reader gets, in a box of 1 px.
      const cut = (b, r) => {
        const texts = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        const words = document.createRange();
        while (b.tagName === "BUTTON" && texts.nextNode()) {
          if (!texts.currentNode.data.trim()) continue;
          let up = texts.currentNode.parentElement;
          while (up !== b && up.getBoundingClientRect().width > 1) up = up.parentElement;
          if (up !== b) continue;
          words.selectNodeContents(texts.currentNode);
          const w = words.getBoundingClientRect();
          if (w.left < r.left - 1 || w.right > r.right + 1) return true;
        }
        return false;
      };
      const all = [...row.querySelectorAll("button, [role=status]")]
        .map((b) => ({ b, r: b.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 2);
      return [
        ...(row.scrollWidth > row.clientWidth ? ["the row scrolls"] : []),
        // Its padding too: the last button stays clear of the window's edge.
        ...(row.lastElementChild.getBoundingClientRect().right > edge.right - 7 ? ["the row is over full by " + Math.round(row.lastElementChild.getBoundingClientRect().right - edge.right + 7)] : []),
        // The note's own words too: shorter ones say it whole where there's less room.
        ...all.filter(({ b }) => b.tagName !== "BUTTON" && b.scrollWidth > b.clientWidth).map(({ b }) => name(b) + " is cut short"),
        ...all.filter(({ b, r }) => r.left < edge.left || r.right > edge.right || r.bottom > edge.bottom || cut(b, r)).map(({ b }) => name(b)),
        ...all.filter(({ r }) => all.some((o) => o.r !== r && o.r.left < r.right - 0.5 && r.left < o.r.right - 0.5 && o.r.top < r.bottom - 0.5 && r.top < o.r.bottom - 0.5)).map(({ b }) => name(b) + " overlaps"),
      ];
    })()`);
  /** Moves Exposure up a step on Basic, as the keyboard does. */
  const grade = async (page: Page) => {
    await dockShows(page, "Basic");
    const exposure = `document.querySelector('#dock [role="slider"][aria-label="Exposure"]')`;
    await page.until(exposure);
    await page.eval(`${exposure}.focus()`);
    for (const type of ["keydown", "keyup"]) {
      await page.eval(
        `${exposure}.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, key: "ArrowRight", shiftKey: true }))`,
      );
    }
    await page.until(`document.querySelector("#dock-actions").textContent.includes("Unsaved")`);
  };

  test("the arrows go through all six tabs, and a dot marks each page the grade sets something on", async () => {
    const page = await open();
    await page.until(TAB);
    expect(await tab(page)).toBe("timeline");
    await page.eval(`${TAB}.focus()`);
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      await keydown(page, "document.activeElement", `{ key: "ArrowRight" }`);
      await page.until(`document.activeElement === ${TAB}`);
      seen.push(await tab(page));
    }
    expect(seen).toEqual(["basic", "wheels", "curves", "finish", "match", "timeline"]);
    await keydown(page, "document.activeElement", `{ key: "ArrowLeft" }`);
    await page.until(`${TAB}.dataset.view === "match"`);
    // Home and End go to the first and the last, and the tab names the page it shows.
    await keydown(page, "document.activeElement", `{ key: "Home" }`);
    await page.until(`document.activeElement === ${TAB} && ${TAB}.dataset.view === "timeline"`);
    await keydown(page, "document.activeElement", `{ key: "End" }`);
    await page.until(`document.activeElement === ${TAB} && ${TAB}.dataset.view === "match"`);
    expect(
      await page.eval<string>(
        `document.getElementById(${TAB}.getAttribute("aria-controls")).ariaLabel`,
      ),
    ).toBe("Match");
    // One list of tabs, and one stop for Tab in it.
    expect(
      await page.eval<number[]>(
        `[document.querySelectorAll('#dock [role="tablist"]').length, document.querySelectorAll('#dock [role="tab"][tabindex="0"]').length]`,
      ),
    ).toEqual([1, 1]);

    const dots = `[...document.querySelectorAll("#dock [data-view]")].filter((t) => t.querySelector("[data-dot]")).map((t) => t.dataset.view)`;
    await grade(page);
    expect(await page.eval<string[]>(dots)).toContain("basic");
    // Still marked, and still to be saved, from the timeline.
    await dockShows(page, "Timeline");
    expect(await page.eval<string[]>(dots)).toContain("basic");
    const row = `document.querySelector("#dock-panel > header").innerText`;
    for (const said of ["Unsaved on clip 1", "Discard", "Save grade"]) {
      expect(await page.eval<string>(row)).toContain(said);
    }
    await shot(page, "timeline-unsaved.png");
    await page.click("Discard", "#dock-panel > header button");
    await page.until(`!${row}.includes("Save grade")`);
    // Saved from the timeline, it says so there, with no button left for nothing.
    await grade(page);
    await dockShows(page, "Timeline");
    await page.click("Save grade", "#dock-panel > header button");
    await page.until(`${row}.includes("Saved just now")`);
    expect(await page.eval<string>(row)).not.toContain("Save grade");
  }, 60_000);

  // A 1024 px window with the list open, at its first width and at its widest.
  test.each([
    [736, 288],
    [544, 480],
  ])(
    "at %i px wide the row cuts nothing off, whatever Save grade says",
    async (width, list) => {
      const page = await open({ side: list }, { width: 1024, height: 800 });
      await page.until(TAB);
      expect(await page.eval<number>(`document.querySelector("#dock").offsetWidth`)).toBe(width);
      const found: Record<string, string[]> = {};
      const look = async (name: string) => {
        await Bun.sleep(200);
        found[name] = await cramped(page);
        await shot(page, `row-${width}-${name.replaceAll(" ", "-")}.png`);
      };
      await page.until(`document.querySelector('#dock [data-row="Clips"] button')`);
      await page.until(`document.querySelector('#dock [aria-label="Which video"]')`);
      await look("timeline");
      await dockShows(page, "Finish");
      await page.until(`document.querySelector('#dock [aria-label="More"]')`);
      await look("a page");
      await grade(page);
      await look("unsaved");
      await dockShows(page, "Timeline");
      await look("unsaved on the timeline");
      await page.eval("window.holdEdit = true");
      await page.eval(
        `[...document.querySelectorAll("#dock button")].find((b) => b.textContent.includes("Save grade")).click()`,
      );
      await page.until(
        `document.querySelector("#dock-panel > header").textContent.includes("Saving")`,
      );
      await look("saving on the timeline");
      await dockShows(page, "Basic");
      await page.until(`document.querySelector("#dock-actions").textContent.includes("Saving")`);
      await look("saving");
      await page.eval("delete window.holdEdit");
      await page.until(`document.querySelector("#dock-actions").textContent.includes("Keep")`);
      await look("saved");
      // Every tab and button is there to press.
      expect(await page.eval<number>(`document.querySelectorAll("#dock [role=tab]").length`)).toBe(
        6,
      );
      // The agent changes the clip under a grade not saved yet: the question goes on a line of its own.
      await grade(page);
      await page.eval(`(() => {
      const k = Object.keys(sessionStorage).find((k) => k.startsWith("mockingbird:grade:"));
      const all = JSON.parse(sessionStorage.getItem(k));
      for (const d of Object.values(all)) d.base = { contrast: 1.5 };
      sessionStorage.setItem(k, JSON.stringify(all));
      window.stale = true;
      location.reload();
    })()`);
      await page.until(`!window.stale && document.querySelector("#dock [data-asks]")`);
      await look("asked");
      const asked = await page.eval<string>(
        `document.querySelector("#dock [data-asks]").innerText`,
      );
      for (const said of ["changed while yours was unsaved", "Keep mine", "Use the agent's"]) {
        expect(asked).toContain(said);
      }
      // Under the row and after it, so Tab goes down the pane, and none of it past the edge.
      expect(
        await page.eval<boolean>(`(() => {
          const [row, ask] = [document.querySelector("#dock-panel > header"), document.querySelector("#dock [data-asks]")];
          const after = !!(row.compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING);
          return after && ask.getBoundingClientRect().top >= row.getBoundingClientRect().bottom - 1 && ask.scrollWidth <= ask.clientWidth;
        })()`),
      ).toBe(true);
      // A thread whose agent is working.
      await page.eval(`location.hash = "t1"`);
      await dockShows(page, "Basic");
      await page.until(
        `document.querySelector("#dock-actions").textContent.includes("The agent is working")`,
      );
      await look("the agent working");
      expect(found).toEqual(Object.fromEntries(Object.keys(found).map((k) => [k, []])));
    },
    60_000,
  );

  test("a grading page, its clips and play bring up the player and leave the keyboard alone; the timeline's clips don't", async () => {
    const page = await open();
    await page.until(TAB);
    await sideShows(page, "Changes");
    // A clip on the timeline: Changes stays.
    const clip = (n: number) =>
      `document.querySelectorAll('#dock-panel [data-row="Clips"] [data-bar]')[${n}]`;
    await page.until(clip(1));
    await page.eval(`${clip(1)}.click()`);
    await page.until(`${clip(1)}.getAttribute("aria-pressed") === "true"`);
    expect(await side(page)).toBe("Changes");
    // A grading tab: Video, with the keyboard still on the grading tab.
    const wheels = `document.querySelector('#dock [data-view="wheels"]')`;
    await page.eval(`${wheels}.focus(); ${wheels}.click()`);
    await page.until(`document.querySelector("#dock [data-wheel]")`);
    expect(await side(page)).toBe("Video");
    expect(await page.eval<boolean>(`document.activeElement === ${wheels}`)).toBe(true);
    // The clip under the player is the one marked, by its name and its outline.
    expect(await page.eval<string>(`${clip(1)}.getAttribute("aria-label")`)).toStartWith("Clip 2,");
    expect(await page.eval<string>(`${clip(1)}.getAttribute("aria-current")`)).toBe("true");
    // A clip there: the side panel opens on Video even from hidden.
    await sideShows(page, "Changes");
    await page.eval(`document.querySelector('button[aria-label="Side panel"]').click()`);
    await page.until(`!document.querySelector("#review-panel").offsetWidth`);
    await page.eval(`${clip(2)}.focus(); ${clip(2)}.click()`);
    await page.until(`${clip(2)}.getAttribute("aria-current") === "true"`);
    await page.until(`document.querySelector("#review-panel video")?.offsetWidth > 0`);
    expect(await page.eval<boolean>(`document.activeElement === ${clip(2)}`)).toBe(true);
    // S cuts nothing on a grading page, and a clip can't be dragged to a new place there.
    const before = await clips(page);
    await keydown(page, clip(2), `{ key: "s" }`);
    await Bun.sleep(300);
    expect(await clips(page)).toBe(before);
    expect(await page.eval<boolean>(`${clip(2)}.classList.contains("cursor-grab")`)).toBe(false);
  }, 60_000);

  test("play works from another tab: Video shows and plays from where the playhead was", async () => {
    const page = await open();
    await page.until(`document.querySelector("#review-panel video")?.readyState >= 1`);
    await page.eval(
      `window.plays = []; HTMLMediaElement.prototype.play = function () { window.plays.push(this.currentTime); return Promise.resolve(); }; 0`,
    );
    await sideShows(page, "Changes");
    await page.until(`!document.querySelector("video").offsetWidth`);
    // A second in: the fake's render is two seconds of the 96 s timeline.
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const r = document.querySelector("#dock [data-ruler]").getBoundingClientRect(); return { x: r.left + r.width / 96, y: r.top + 5 }; })()`,
    );
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    const play = `document.querySelector('#dock button[aria-label="Play"]')`;
    await page.eval(`${play}.focus(); ${play}.click()`);
    await page.until(`window.plays.length === 1`);
    expect(await side(page)).toBe("Video");
    // Within the pixel pressed, which is a tenth of a second there.
    expect(Math.abs((await page.eval<number>("window.plays[0]")) - 1)).toBeLessThan(0.15);
    expect(await page.eval<boolean>(`document.activeElement === ${play}`)).toBe(true);
  }, 30_000);

  test("the ruler is dragged along, and on a grading page says how long the video is, with room for an hour's clock", async () => {
    const page = await open();
    const ruler = `document.querySelector("#dock [data-ruler]")`;
    await page.until(ruler);
    const box = await page.eval<{ x: number; y: number; w: number }>(
      `(() => { const r = ${ruler}.getBoundingClientRect(); return { x: r.left, y: r.top + 5, w: r.width }; })()`,
    );
    const head = () =>
      page.eval<number>(`parseFloat(document.querySelector("#dock [data-playhead]").style.left)`);
    await page.mouse("move", box.x + box.w / 4, box.y);
    await page.mouse("down", box.x + box.w / 4, box.y);
    await page.mouse("move", box.x + box.w / 2, box.y);
    await page.until(
      `Math.abs(parseFloat(document.querySelector("#dock [data-playhead]").style.left) - 50) < 1`,
    );
    // Past the end it stops there, and nothing scrolls for it.
    await page.mouse("move", box.x + box.w + 10, box.y + 60);
    await page.mouse("up", box.x + box.w + 10, box.y + 60);
    expect(await head()).toBe(100);
    const over = `(() => { const s = document.querySelector("#dock [data-zoom]"); return s.scrollWidth - s.clientWidth; })()`;
    expect(await page.eval<number>(over)).toBe(0);
    expect(await page.eval<string>("getSelection().toString()")).toBe("");
    // A grading page has no bar over its clips, so its ruler has the time and the length.
    await dockShows(page, "Colour");
    await page.until(`${ruler}.querySelector("[data-end]")?.textContent === "1:36"`);
    // Its clock, at the longest it gets, to the pixel.
    expect(
      await page.eval<number>(`(() => {
        const time = document.querySelector('#dock button[aria-label="Play"]').parentElement.lastElementChild;
        time.textContent = "1:00:00.0";
        return ${ruler}.getBoundingClientRect().left - time.getBoundingClientRect().right;
      })()`),
    ).toBeGreaterThan(-0.5);
  }, 30_000);

  test("the graded picture leaves the player with the grading pages, and with the dock", async () => {
    const page = await open();
    await grade(page);
    const graded = `document.querySelector("img[data-graded]")`;
    await page.until(graded);
    await dockShows(page, "Timeline");
    await page.until(`!${graded}`);
    await dockShows(page, "Basic");
    await page.until(graded);
    // What More offers: only what there is something to do for.
    const more = `document.querySelector('#dock [aria-label="More"]')`;
    await keydown(page, more, `{ key: "Enter" }`);
    await page.until(`document.querySelector('[role="menuitem"]')`);
    expect(
      await page.eval<[string, boolean][]>(
        `[...document.querySelectorAll('[role="menuitem"]')].map((i) => [i.textContent, i.ariaDisabled !== "true"])`,
      ),
    ).toEqual([
      ["Reset this page", true],
      ["Reset the whole grade", true],
      ["Apply to every clip", true],
      ["Colour notes", true],
    ]);
    // Save's keys are the menu's while it's open.
    await keydown(page, "document.activeElement", `{ key: "s", metaKey: true }`);
    await page.click("Reset the whole grade", '[role="menuitem"]');
    await page.until(`!document.querySelector("#dock-actions").textContent.includes("Unsaved")`);
    await keydown(page, more, `{ key: "Enter" }`);
    await page.until(`document.querySelector('[role="menuitem"]')`);
    expect(
      await page.eval<boolean>(
        `[...document.querySelectorAll('[role="menuitem"]')][1].ariaDisabled === "true"`,
      ),
    ).toBe(true);
    await keydown(page, "document.activeElement", `{ key: "Escape" }`);
    await page.eval(`document.querySelector('#dock button[aria-label="Close the dock"]').click()`);
    await page.until(`!${graded}`);
  }, 60_000);

  test("the list of keys shows whole over a dock at its least height", async () => {
    const page = await open({ dockHeight: 180 });
    const button = `document.querySelector('#dock button[aria-label="Keyboard shortcuts"]')`;
    await page.until(button);
    await page.eval(`${button}.click()`);
    const list = `document.querySelector('section[aria-label="Keyboard shortcuts"]')`;
    await page.until(list);
    expect(
      await page.eval<boolean>(`(() => {
        const r = ${list}.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + 4);
        return r.top >= 0 && r.bottom <= innerHeight && ${list}.contains(top);
      })()`),
    ).toBe(true);
    await shot(page, "shortcuts.png");
  }, 30_000);

  test("the timeline zooms about the pointer, steps by frame and splits at the player", async () => {
    const page = await open();
    const row = `document.querySelector('#dock-panel [data-row="Clips"]')`;
    await page.until(row);
    const zoom = () =>
      page.eval<number>(`Number(document.querySelector("#dock-panel [data-zoom]").dataset.zoom)`);
    const wide = () =>
      page.eval<number>(`document.querySelector("#dock-panel [data-zoom]").scrollWidth`);
    expect(await zoom()).toBe(1);
    const flat = await wide();

    // Ctrl and the wheel zoom in; the wheel alone doesn't.
    const at = await centre(page, row);
    const wheel = (init: string) =>
      page.eval(
        `${row}.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: ${at.x}, clientY: ${at.y}, ...${init} }))`,
      );
    await wheel(`{ deltaY: -100 }`);
    expect(await zoom()).toBe(1);
    await wheel(`{ ctrlKey: true, deltaY: -100 }`);
    await page.until(`Number(document.querySelector("#dock-panel [data-zoom]").dataset.zoom) > 2`);
    expect(await wide()).toBeGreaterThan(flat * 2);
    await shot(page, "timeline-tab.png");
    // The grading pages show it as far in, at the same place.
    const at2 = `(() => { const z = document.querySelector("#dock-panel [data-zoom]"); return [z.dataset.zoom, Math.round(z.scrollLeft)].join(); })()`;
    const was = await page.eval<string>(at2);
    await dockShows(page, "Basic");
    await page.until(`document.querySelector("#dock-panel [data-zoom]")`);
    expect(await page.eval<string>(at2)).toBe(was);
    await dockShows(page, "Timeline");
    expect(await page.eval<string>(at2)).toBe(was);
    await wheel(`{ ctrlKey: true, deltaY: 1000 }`);
    await page.until(`document.querySelector("#dock-panel [data-zoom]").dataset.zoom === "1.00"`);

    // Right steps a frame at a time, and S cuts the clip under the player in two.
    const before = await clips(page);
    // The fake's video is 60 fps: twenty frames is a third of a second, far enough in to split.
    for (let i = 0; i < 20; i++) await keydown(page, "document.body", `{ key: "ArrowRight" }`);
    // Typing in a field leaves the keys alone.
    await page.eval(
      `document.body.append(Object.assign(document.createElement("input"), { id: "typed" }))`,
    );
    await keydown(page, `document.querySelector("#typed")`, `{ key: "s" }`);
    await Bun.sleep(200);
    expect(await clips(page)).toBe(before);
    // So does a control with focus: S on a button or a slider splits nothing.
    await page.eval(
      `document.body.append(Object.assign(document.createElement("button"), { id: "own" }))`,
    );
    await keydown(page, `document.querySelector("#own")`, `{ key: "s" }`);
    await Bun.sleep(200);
    expect(await clips(page)).toBe(before);
    await page.eval(`document.querySelector("#own").setAttribute("role", "slider")`);
    await keydown(page, `document.querySelector("#own")`, `{ key: "s" }`);
    await Bun.sleep(200);
    expect(await clips(page)).toBe(before);
    await keydown(page, "document.body", `{ key: "s" }`);
    await page.until(
      `document.querySelectorAll('#dock-panel [data-row="Clips"] [data-bar]').length === ${before + 1}`,
    );

    // A clicked clip bar keeps focus, and S still splits; so again at a new playhead.
    const bar = `document.querySelector('#dock-panel [data-row="Clips"] [data-bar]')`;
    await page.eval(`${bar}.focus()`);
    for (let i = 0; i < 20; i++) await keydown(page, "document.body", `{ key: "ArrowRight" }`);
    await keydown(page, bar, `{ key: "s" }`);
    await page.until(
      `document.querySelectorAll('#dock-panel [data-row="Clips"] [data-bar]').length === ${before + 2}`,
    );
  }, 30_000);

  test("a change's before and after wipe with the handle, and with the arrow keys", async () => {
    const page = await open({ dock: false });
    await sideShows(page, "Changes");
    // The first row of What changed is open to its wipe from the start (#666).
    const row = (n: number) =>
      `document.querySelectorAll('#review-panel [aria-label="What changed"] > li')[${n}]`;
    const handle = `${row(0)}.querySelector('[role="slider"]')`;
    await page.until(handle);
    await page.eval(`${handle}.scrollIntoView({ block: "center" })`);
    const value = () => page.eval<number>(`Number(${handle}.getAttribute("aria-valuenow"))`);
    expect(await value()).toBe(50);
    await shot(page, "review-tab.png");

    // The frame is the picture's shape, so a vertical video's wipe isn't drawn in a wide box.
    const frame = `${handle}.parentElement`;
    await page.until(
      `(() => { const i = ${frame}.querySelector("img"); return i.complete && i.naturalWidth > 0; })()`,
    );
    const shapes = await page.eval<number[]>(`(() => {
      const f = ${frame}, i = f.querySelector("img"), b = f.getBoundingClientRect();
      return [b.width / b.height, i.naturalWidth / i.naturalHeight];
    })()`);
    expect(shapes[0]).toBeCloseTo(shapes[1] ?? 0, 1);

    // The handle follows the pointer, in steps, until it's let go.
    const at = await centre(page, handle);
    await page.mouse("move", at.x, at.y);
    await page.mouse("down", at.x, at.y);
    for (const dx of [20, 40, 60]) await page.mouse("move", at.x + dx, at.y);
    await page.mouse("up", at.x + 60, at.y);
    expect(await value()).toBeGreaterThan(55);
    const dragged = await value();

    // Let go somewhere the last move didn't reach: drawn there before anything else runs (#930).
    await page.mouse("move", at.x + 60, at.y);
    await page.mouse("down", at.x + 60, at.y);
    const released = await page.eval<number>(`(async () => {
      const h = ${handle}, frame = h.parentElement.getBoundingClientRect();
      const x = frame.left + frame.width / 4, pointerId = 1;
      h.parentElement.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId, clientX: x }));
      await null;
      return Number(h.getAttribute("aria-valuenow"));
    })()`);
    await page.mouse("up", at.x + 60, at.y);
    expect(released).toBe(25);
    await page.eval(`${handle}.focus()`);
    await keydown(page, handle, `{ key: "End" }`);
    for (const x of [at.x + 60, at.x]) await page.mouse("move", x, at.y);
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x + 60, at.y);
    await page.mouse("up", at.x + 60, at.y);
    await page.until(`Number(${handle}.getAttribute("aria-valuenow")) === ${dragged}`);

    // The arrows move it 2%, Shift 10%, End to the far side.
    await page.eval(`${handle}.focus()`);
    await keydown(page, handle, `{ key: "ArrowLeft" }`);
    expect(await value()).toBe(dragged - 2);
    await keydown(page, handle, `{ key: "ArrowLeft", shiftKey: true }`);
    expect(await value()).toBe(dragged - 12);
    await keydown(page, handle, `{ key: "End" }`);
    expect(await value()).toBe(100);

    // Another change, another picture to compare, from the middle.
    await page.eval(`${row(1)}.querySelector("button").click()`);
    await page.until(`${row(1)}.querySelector('[role="slider"]')`);
    expect(
      await page.eval<string>(
        `${row(1)}.querySelector('[role="slider"]').getAttribute("aria-valuenow")`,
      ),
    ).toBe("50");
  }, 30_000);
});
