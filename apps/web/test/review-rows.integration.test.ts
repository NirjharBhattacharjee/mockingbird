import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, GIT_WORDS, launch, type Page, sideShows } from "./browser.ts";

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
    await chrome?.close();
    server?.stop(true);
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
      expect(marks).toEqual(["changed", "changed", "changed", "added", "added", "removed"]);
      // Pictures first, then the words.
      const order = await page.eval<boolean>(`${list}.every((li) => {
      const b = li.querySelector("button"), pics = b.querySelector("[aria-hidden] img");
      return !!pics && b.textContent.length > 0 && b.lastElementChild.textContent.length > 0;
    })`);
      expect(order).toBe(true);
      // An added clip has no before; a removed one no after.
      const sides = await page.eval<number[]>(
        `${list}.map((li) => li.querySelectorAll("button [aria-hidden] img").length)`,
      );
      expect(sides).toEqual([2, 2, 2, 2, 1, 1]);
      // Keep this version is under the rows.
      expect(await page.eval<boolean>(under(where, list))).toBe(true);
      expect(
        GIT_WORDS.test(await page.eval<string>(`document.querySelector("${where}").innerText`)),
      ).toBe(false);
      expect(await page.eval<string>(`document.querySelector("${where}").innerText`)).not.toContain(
        "Diff",
      );
      await shots(page, `review-changes-${name}`);

      // A row opens to the large before and after, as a wipe.
      await page.eval(`${list}[0].querySelector("button").click()`);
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
        const words = list.map((li) => li.querySelector("button[aria-expanded]").lastElementChild.clientWidth);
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
