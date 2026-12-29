import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { GIT_WORDS, type launch, type Page, sideShows } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The Review tab as rows (#666), on the in-page fake server in the pinned
 * headless Chrome: What changed, a row of pictures for each thing keeping
 * changes, and History, where 50 versions of one slider's saves fold to 8
 * rows. With MOCKINGBIRD_SHOTS set to a folder, it saves each in the dock and
 * the side panel, in Mocha and Latte.
 */

const rows = (where: string, list: string) =>
  `[...document.querySelectorAll('${where} [aria-label="${list}"] > li')]`;

/** Keep this version comes after the last row, and is in sight however far the rows go. */
const under = (where: string, list: string) => `(() => {
  const keep = [...document.querySelectorAll("${where} button")].find((b) => b.innerText === "Keep this version");
  if (!keep) return false;
  const after = ${list}.at(-1).compareDocumentPosition(keep) & Node.DOCUMENT_POSITION_FOLLOWING;
  const box = document.querySelector("${where}").getBoundingClientRect(), k = keep.getBoundingClientRect();
  return !!after && k.top >= box.top && k.bottom <= box.bottom + 1;
})()`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the Review tab's rows (integration)", () => {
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
  /** A fake thread with Review open in the dock, or in the side panel with the dock shut. */
  const open = async (dock: boolean, long = false): Promise<Page> => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake${long ? "&long" : ""}#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    const saved = JSON.stringify({ layout: { dock, tab: "review" } });
    await page.eval(`localStorage.setItem("mockingbird:prefs", ${JSON.stringify(saved)})`);
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    if (!dock) await sideShows(page, "Review");
    return page;
  };
  const shots = async (page: Page, name: string) => {
    const dir = process.env.MOCKINGBIRD_SHOTS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    for (const theme of ["mocha", "latte"]) {
      await page.eval(`document.documentElement.dataset.theme = "${theme}"`);
      await page.eval("new Promise((r) => setTimeout(r, 300))");
      await page.shot(join(dir, `${name}-${theme}.png`));
    }
  };

  test.each([
    ["dock", true, "#dock-panel"],
    ["side", false, "#review-panel"],
  ])(
    "What changed: a row of pictures for each change, marked, that opens larger (%s)",
    async (name, dock, where) => {
      const page = await open(dock);
      const list = rows(where, "What changed");
      await page.until(`${list}.length > 0`);
      // One row each, with its mark: green plus, red minus, yellow changed.
      const marks = await page.eval<string[]>(
        `${list}.map((li) => li.querySelector("[data-kind]").dataset.kind)`,
      );
      expect(marks).toEqual([
        "changed",
        "changed",
        "changed",
        "added",
        "added",
        "changed",
        "removed",
      ]);
      // Pictures first, then the words.
      const order = await page.eval<boolean>(`${list}.every((li) => {
      const line = li.firstElementChild.firstElementChild;
      return !!line.querySelector(":scope > [aria-hidden] :is(img, [data-tile])") && line.lastElementChild.textContent.length > 0;
    })`);
      expect(order).toBe(true);
      // One picture for an added or a removed clip; an icon, and no button, for a change with none.
      const sides = await page.eval<number[]>(
        `${list}.map((li) => li.firstElementChild.querySelectorAll("img").length)`,
      );
      expect(sides).toEqual([2, 2, 2, 2, 1, 0, 1]);
      const bare = `${list}[5]`;
      expect(await page.eval<number>(`${bare}.querySelectorAll("button, img").length`)).toBe(0);
      expect(await page.eval<number>(`${bare}.querySelectorAll("[data-tile] svg").length`)).toBe(1);
      // The first is open from the start, and no other.
      const opened = `${list}.map((li) => li.querySelector("[aria-expanded]")?.getAttribute("aria-expanded") ?? "none")`;
      expect(await page.eval<string[]>(opened)).toEqual([
        "true",
        "false",
        "false",
        "false",
        "false",
        "none",
        "false",
      ]);
      // One picture is as wide as its side of the row, with no black half.
      const alone = await page.eval<number>(
        `(() => { const i = ${list}[4].querySelector("img"); return i.clientWidth - i.parentElement.clientWidth; })()`,
      );
      expect(alone).toBe(0);
      // Keep this version is under the rows.
      expect(await page.eval<boolean>(under(where, list))).toBe(true);
      expect(
        GIT_WORDS.test(await page.eval<string>(`document.querySelector("${where}").innerText`)),
      ).toBe(false);
      expect(await page.eval<string>(`document.querySelector("${where}").innerText`)).not.toContain(
        "Diff",
      );
      await shots(page, `review-changes-${name}`);

      // Open, a row shows the large before and after, as a wipe.
      await page.until(`${list}[0].querySelector('[role="slider"]')`);
      await shots(page, `review-changes-open-${name}`);
    },
    60_000,
  );

  test("History's words keep room beside Go back to this in a laptop's window (#908)", async () => {
    const page = await open(false, true);
    for (const width of [1024, 1200, 1280]) {
      await page.view({ width, height: 800 });
      await page.click("History", "#review-panel button");
      const list = rows("#review-panel", "History");
      await page.until(`${list}.length === 8`);
      const fit = await page.eval<{ words: number; out: number }>(`(() => {
        const list = ${list}, edge = list[0].getBoundingClientRect().right;
        const words = list.map((li) => li.firstElementChild.firstElementChild.lastElementChild.clientWidth);
        const out = list.flatMap((li) => [...li.querySelectorAll("button")]).map((b) => b.getBoundingClientRect().right - edge);
        const panel = document.querySelector("#review-panel").getBoundingClientRect().right;
        return { words: Math.min(...words), out: Math.max(...out, edge - panel) };
      })()`);
      expect(fit.words).toBeGreaterThan(150);
      expect(fit.out).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  test.each([
    ["dock", true, "#dock-panel"],
    ["side", false, "#review-panel"],
  ])(
    "History: 50 versions fold to 8 rows, each with Go back to this (%s)",
    async (name, dock, where) => {
      const page = await open(dock, true);
      await page.click("History", `${where} button`);
      const list = rows(where, "History");
      await page.until(`${list}.length > 0`);
      expect(await page.eval<number>(`${list}.length`)).toBe(8);
      const saves = await page.eval<string[]>(`${list}.map((li) => li.dataset.saves)`);
      expect(saves).toEqual(["43", "1", "1", "1", "1", "1", "1", "1"]);
      expect(await page.eval<string>(`${list}[0].innerText`)).toContain("43 saves");
      // Every row but the newest goes back; the newest is where the thread is.
      const backs = await page.eval<boolean[]>(
        `${list}.map((li) => [...li.querySelectorAll(":scope > div button")].some((b) => b.innerText.includes("Go back to this")))`,
      );
      expect(backs).toEqual([false, true, true, true, true, true, true, true]);
      // Keep this version is under History too.
      expect(await page.eval<boolean>(under(where, list))).toBe(true);
      await shots(page, `review-history-${name}`);

      // The fold opens to its pictures and each earlier save, which can be gone back to.
      await page.eval(`${list}[0].querySelector("button").click()`);
      await page.until(
        `${list}[0].querySelectorAll('[aria-label="Earlier saves"] > li').length === 42`,
      );
      await shots(page, `review-history-open-${name}`);
      await page.click(
        "Go back to this",
        `${where} [aria-label="History"] > li:nth-child(2) button`,
      );
      await page.click("Go back", '[role="dialog"] button');
      // Going back is a version of its own, newest.
      await page.until(`${list}.length === 9 && ${list}[0].innerText.includes("Went back to")`);
    },
    60_000,
  );

  test("History's row with no picture and nothing more to say shows an icon and doesn't open", async () => {
    const page = await open(false, true);
    await page.click("History", "#review-panel button");
    const list = rows("#review-panel", "History");
    await page.until(`${list}.length === 8`);
    const bare = `${list}.find((li) => li.innerText.includes("new order"))`;
    expect(await page.eval<number>(`${bare}.querySelectorAll("[data-tile] svg").length`)).toBe(1);
    expect(await page.eval<number>(`${bare}.querySelectorAll("[aria-expanded], img").length`)).toBe(
      0,
    );
    // Going back to it is still there.
    expect(await page.eval<string>(`${bare}.innerText`)).toContain("Go back to this");
  }, 30_000);

  test("one picture opens to it, its label at the top, and a vertical one keeps its width", async () => {
    const page = await open(false);
    const row = `${rows("#review-panel", "What changed")}[4]`;
    await page.until(row);
    await page.eval(`${row}.querySelector("button").click()`);
    const figure = `${row}.querySelector("figure")`;
    await page.until(`${figure}?.querySelector("img").naturalWidth > 0`);
    const label = () =>
      page.eval<{ said: string; top: number }>(`(() => {
        const f = ${figure}, tag = f.querySelector("figcaption span");
        return { said: tag.textContent, top: tag.getBoundingClientRect().top - f.getBoundingClientRect().top };
      })()`);
    await page.until(`${figure}.innerText.trim() === "After"`);
    expect((await label()).top).toBeLessThan(16);
    // A 9:16 picture in its place: as tall as a 16:9 one would leave it 144 px wide.
    await page.eval(
      `${figure}.querySelector("img").src = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='90' height='160'/>"`,
    );
    await page.until(`${figure}.getBoundingClientRect().height > ${figure}.clientWidth`);
    expect(await page.eval<number>(`${figure}.clientWidth`)).toBeGreaterThanOrEqual(220);
  }, 30_000);

  test("a row the user shuts stays shut after a look at History", async () => {
    const page = await open(false);
    const list = rows("#review-panel", "What changed");
    await page.until(`${list}[0]?.querySelector('[role="slider"]')`);
    const line = `${list}[0].querySelector("button[aria-expanded]")`;
    await page.eval(`${line}.click()`);
    await page.until(`${line}.getAttribute("aria-expanded") === "false"`);
    await page.click("History", "#review-panel button");
    await page.until(`${rows("#review-panel", "History")}.length > 0`);
    await page.click("What changed", "#review-panel button");
    await page.until(`${list}.length > 0`);
    expect(await page.eval<string>(`${line}.getAttribute("aria-expanded")`)).toBe("false");
  }, 30_000);

  const KEEP = `[...document.querySelectorAll("#review-panel button")].find((b) => b.innerText === "Keep this version")`;

  test("once it's kept, the Keep bar goes and the keyboard is on the view that shows", async () => {
    const page = await open(false);
    await page.until(KEEP);
    await page.eval(`${KEEP}.focus(), ${KEEP}.click()`);
    const yes = `[...document.querySelectorAll('[role="dialog"] button')].find((b) => /^Keep/.test(b.innerText) && !b.disabled)`;
    await page.until(yes);
    await page.eval(`${yes}.click()`);
    await page.until(`!${KEEP}`);
    await page.until(`document.activeElement.dataset.view === "history"`);
  }, 30_000);

  test("a row the keyboard goes to is clear of the Keep bar", async () => {
    const page = await open(false);
    await page.view({ width: 1440, height: 600 });
    const last = `${rows("#review-panel", "What changed")}.at(-1)?.querySelector("button")`;
    await page.until(last);
    await page.eval(`${last}.focus()`);
    await page.eval("new Promise((r) => requestAnimationFrame(() => r()))");
    const over = await page.eval<number>(
      `${last}.getBoundingClientRect().bottom - ${KEEP}.parentElement.getBoundingClientRect().top`,
    );
    expect(over).toBeLessThanOrEqual(1);
  }, 30_000);

  test("on a phone the Keep bar's words have the whole width, and every control is a finger's height", async () => {
    const page = await open(false);
    await page.view({ width: 360, height: 900 });
    await page.click("Tabs", "header button");
    await sideShows(page, "Review");
    await page.until(KEEP);
    const bar = await page.eval<{ high: number; under: boolean }>(`(() => {
      const keep = ${KEEP}, bar = keep.parentElement;
      return { high: bar.offsetHeight, under: keep.getBoundingClientRect().top >= bar.querySelector("p").getBoundingClientRect().bottom };
    })()`);
    expect(bar.under).toBe(true);
    // It was 122 px with the words squeezed beside the button, over 16 px of gap.
    expect(bar.high).toBeLessThanOrEqual(110);
    const small = `[...document.querySelectorAll("#review-panel [data-versions] button")].filter((b) => b.offsetHeight < 40).map((b) => b.innerText)`;
    expect(await page.eval<string[]>(small)).toEqual([]);
    await shots(page, "changes-360");
    await page.click("History", "#review-panel button");
    await page.until(`${rows("#review-panel", "History")}.length > 0`);
    expect(await page.eval<string[]>(small)).toEqual([]);
    await shots(page, "history-360");
    await page.view({ width: 484, height: 900 });
    await shots(page, "history-484");
    await page.click("What changed", "#review-panel button");
    await shots(page, "changes-484");
  }, 60_000);

  test.each([
    ["dock", true, "#dock-panel"],
    ["side", false, "#review-panel"],
  ])(
    "the Keep bar is at the foot of the tab, however short the list (%s)",
    async (_, dock, where) => {
      const page = await open(dock);
      // Tall enough that the rows don't reach the foot, in the dock too.
      await page.view({ width: 1440, height: 1800 });
      const root = `document.querySelector("${where} [data-versions]")`;
      await page.until(root);
      await page.eval(`${root}.querySelector("[aria-expanded='true']")?.click()`);
      const gap = `(() => {
        const root = ${root}, box = root.parentElement;
        const bar = [...root.querySelectorAll("button")].find((b) => b.innerText === "Keep this version").parentElement;
        // On the very edge, so no row shows under it.
        return box.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom;
      })()`;
      if (!dock) expect(Math.abs(await page.eval<number>(gap))).toBeLessThanOrEqual(1);
      // Short of room, it stays in sight.
      await page.view({ width: 1440, height: 500 });
      await page.until(`Math.abs(${gap}) <= 1`);
    },
    30_000,
  );

  test("a picture that didn't come is asked for once more, half a minute later (#1092)", async () => {
    const page = await open(true);
    const row = `${rows("#dock", "What changed")}[0]`;
    await page.until(row);
    await page.eval(`${row}.querySelector("button[aria-expanded='false']")?.click()`);
    // The large ones: the small pair is in the row's button.
    const large = `[...${row}.querySelectorAll("img")].filter((i) => !i.closest("button"))`;
    await page.until(`${large}.length > 0`);
    const all = await page.eval<number>(`${large}.length`);
    await page.eval(`(() => {
      const { setTimeout } = window;
      window.waits = 0;
      window.setTimeout = (f, ms, ...a) => {
        if (!(ms > 30_000 && ms < 40_000)) return setTimeout(f, ms, ...a);
        window.waits++;
        return setTimeout(f, 700);
      };
    })()`);
    const fail = async () => {
      await page.eval(`${large}[0].dispatchEvent(new Event("error"))`);
      await page.until(`${large}.length < ${all}`);
    };
    await fail();
    await page.until(`${large}.length === ${all}`);
    // One that's really gone isn't asked for again and again.
    await fail();
    await Bun.sleep(1200);
    expect(await page.eval<number>("window.waits")).toBe(1);
    expect(await page.eval<number>(`${large}.length`)).toBeLessThan(all);
  }, 30_000);
});
