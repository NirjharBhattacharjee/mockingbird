import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dockShows, type launch, type Page, sideShows } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The Colour tab's pages fill the room they have (#665), measured in the
 * pinned Chrome on the fake (`?fake`). The empty share is the part of the
 * page's controls area to the right of its last control. With
 * MOCKINGBIRD_SHOTS set to a folder, it saves every page at 1920 px in
 * Latte and Mocha, the side panel at 360 px and the Levels scope.
 */

/** Each page's name and its empty share, from 0 to 1. */
const EMPTY = `(() => {
  const out = [];
  const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const p = document.querySelector('#dock-panel [role="tabpanel"]');
  const box = p.getBoundingClientRect();
  const controls = [...p.querySelectorAll('button, input, select, canvas, img, h4, [role="slider"], [role="application"]')].filter(seen);
  const right = Math.max(...controls.map((el) => el.getBoundingClientRect().right));
  return { page: p.getAttribute("aria-label"), width: Math.round(box.width), empty: Math.max(0, (box.right - right) / box.width) };
})()`;

/** How wide each hexagon's brightness track is, in px. */
const TRACKS = `[...document.querySelectorAll('#dock-panel [role="slider"][aria-label$=" master"]')].map((el) => Math.round(el.getBoundingClientRect().width))`;

/** What in the side panel's Colour tab is cut off: wider than its box, or past the panel's edges. */
const CUT = `(() => {
  const panel = document.querySelector("#review-panel");
  const edge = panel.getBoundingClientRect();
  const body = panel.querySelector('[role="tabpanel"]:not([hidden]) [role="tabpanel"]')?.closest(".overflow-auto") ?? panel;
  // Bigger than the 1 px box a screen reader's text has.
  const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
  const name = (el) => el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30) || el.tagName;
  const all = [...body.querySelectorAll("button, input, select, canvas, img, h4, label, span, [role]")].filter(seen);
  return {
    width: Math.round(edge.width),
    // Cut: wider than a box that hides what overflows it, as a truncated name is.
    clipped: all.filter((el) => el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(getComputedStyle(el).overflowX)).map(name),
    // Past the panel's edges, but for what's in a row that scrolls sideways, as the clips are.
    outside: all
      .filter((el) => !el.parentElement.closest('[class*="overflow-x-auto"]'))
      .filter((el) => { const r = el.getBoundingClientRect(); return r.left < edge.left - 1 || r.right > edge.right + 1; })
      .map(name),
    scrolls: body.scrollWidth > body.clientWidth,
  };
})()`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("colour layout", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  const shots = process.env.MOCKINGBIRD_SHOTS;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
    if (shots) mkdirSync(shots, { recursive: true });
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async (width: number, height: number, dark = true) => {
    const page = await chrome.open("about:blank");
    await page.view({ width, height, dark });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  const tabs = (page: Page, where: string) =>
    page.eval<string[]>(
      `[...document.querySelectorAll('${where} [role="tab"][data-view]')].map((t) => t.firstChild.textContent).filter((t) => t !== "Timeline")`,
    );
  const pick = async (page: Page, where: string, name: string) => {
    await page.click(name, `${where} [role="tab"][data-view]`);
    await page.until(
      `document.querySelector('${where} [role="tabpanel"][aria-label="${name}"]')?.querySelector("button, input, canvas")`,
    );
    await Bun.sleep(300);
  };

  for (const [width, height] of [
    [1440, 900],
    [1920, 1080],
  ] as const) {
    test(`at ${width} px every page leaves under 10% of its controls area empty`, async () => {
      const page = await open(width, height);
      await dockShows(page, "Colour");
      await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
      const found: { page: string; width: number; empty: number }[] = [];
      let tracks: number[] = [];
      for (const name of await tabs(page, "#dock-panel")) {
        await pick(page, "#dock-panel", name);
        found.push(await page.eval(EMPTY));
        if (name === "Hex") tracks = await page.eval(TRACKS);
      }
      console.log(`brightness tracks at ${width}: ${tracks.join(", ")} px`);
      // Each hexagon's brightness has room to be dragged.
      expect(tracks.length).toBe(4);
      for (const t of tracks) expect(t).toBeGreaterThanOrEqual(80);
      console.log(
        `empty at ${width}: ${found.map((f) => `${f.page} ${Math.round(f.empty * 100)}% of ${f.width}`).join(", ")}`,
      );
      expect(found.length).toBe(5);
      for (const f of found)
        expect({ page: f.page, under: f.empty < 0.1 }).toEqual({ page: f.page, under: true });
    }, 60_000);
  }

  test("in a 360 px window nothing is cut off, the picture is on top and Save grade at the bottom", async () => {
    const page = await open(360, 900);
    await page.click("Tabs", "header button");
    await sideShows(page, "Colour");
    await page.until(`document.querySelector("#review-panel [aria-label='Clips']")`);
    const cut: Record<string, unknown> = {};
    for (const name of await tabs(page, "#review-panel")) {
      await pick(page, "#review-panel", name);
      cut[name] = await page.eval(CUT);
      if (shots) await page.shot(join(shots, `side-360-${name.toLowerCase()}.png`));
    }
    // The numbers in the hexagons' place: their tables (R G B, zone a b, the CDL) fit too.
    await pick(page, "#review-panel", "Hex");
    await page.click("Show", "#review-panel [role=tabpanel] button");
    await Bun.sleep(300);
    cut.Numbers = await page.eval(CUT);
    if (shots) await page.shot(join(shots, "side-360-numbers.png"));
    console.log(`cut at 360: ${JSON.stringify(cut)}`);
    for (const [name, c] of Object.entries(cut)) {
      expect({ name, ...(c as object) }).toMatchObject({
        name,
        width: 360,
        clipped: [],
        outside: [],
        scrolls: false,
      });
    }
    // The Video tab isn't on screen, so Colour shows its own picture, above the controls.
    const order = await page.eval<{ picture: number; tabs: number; save: number }>(`(() => {
      const p = document.querySelector("#review-panel");
      const top = (el) => el?.getBoundingClientRect().top ?? -1;
      return {
        picture: top(p.querySelector("[data-colour-picture]")),
        tabs: top(p.querySelector('[aria-label="Colour controls"]')),
        save: top([...p.querySelectorAll("button")].find((b) => b.textContent.includes("Save grade"))),
      };
    })()`);
    expect(order.picture).toBeGreaterThan(0);
    expect(order.picture).toBeLessThan(order.tabs);
    expect(order.save).toBeGreaterThan(order.tabs);
    // Save grade sits on the panel's bottom edge, with nothing showing under it, scrolled or not.
    for (const to of ["0", "body.scrollHeight"]) {
      const gap = await page.eval<number>(`(() => {
        const save = [...document.querySelectorAll("#review-panel button")].find((b) => b.textContent.includes("Save grade"));
        const body = save.closest(".overflow-auto");
        body.scrollTop = ${to};
        return body.getBoundingClientRect().bottom - save.parentElement.getBoundingClientRect().bottom;
      })()`);
      expect(Math.abs(gap)).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  test("a window made narrow: the dock goes, and Colour is a side panel tab with its own picture", async () => {
    const page = await open(1440, 900);
    await dockShows(page, "Colour");
    await page.view({ width: 900, height: 900 });
    await page.until(`!document.querySelector("#dock")`);
    await page.click("Tabs", "fieldset button");
    await sideShows(page, "Colour");
    await page.until(`document.querySelector("#review-panel [aria-label='Clips']")`);
    if (shots) await page.shot(join(shots, "colour-900.png"));
    expect(
      await page.eval<boolean>(`!!document.querySelector("#review-panel [data-colour-picture]")`),
    ).toBe(true);
  }, 60_000);

  // Linux's own font is wider than a Mac's: Verdana stands in for it.
  for (const font of ["", 'Verdana, "DejaVu Sans", sans-serif'])
    test(`Numbers' CDL is cut off, and the way back over it, at no width from 360 to 1400 px${font && ", in a wide font"}`, async () => {
      const page = await open(1440, 900);
      if (font)
        await page.eval(
          `document.documentElement.style.setProperty("--font-ui", ${JSON.stringify(font)})`,
        );
      await dockShows(page, "Colour");
      await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
      await pick(page, "#dock-panel", "Hex");
      await page.click("Show", "#dock-panel [role=tabpanel] button");
      await Bun.sleep(300);
      // How bold a number that's set is, which is wider.
      const set = `document.querySelector('#dock-panel [aria-label="Offset red"]')`;
      await page.eval(`${set}.focus()`);
      await page.text("0.1");
      await page.key("Enter");
      await page.until(`getComputedStyle(${set}).fontWeight !== "400"`);
      const bold = await page.eval<string>(`getComputedStyle(${set}).fontWeight`);
      type Cut = { clipped: string[]; cols: number; scrolls: boolean; under: boolean };
      const cut: Record<number, Cut> = {};
      for (let w = 360; w <= 1400; w += 40) {
        // The container's width alone changes: the dock's own box is set.
        cut[w] = await page.eval(`(() => {
        const d = document.querySelector('#dock-panel [role="tabpanel"][aria-label="Hex"]').firstElementChild;
        const box = d.closest("[data-colour]");
        box.style.width = "${w}px";
        box.style.maxWidth = "${w}px";
        const grid = d.querySelector('[aria-label="CDL"]').parentElement;
        const r = d.getBoundingClientRect();
        const cdl = d.querySelector('[aria-label="CDL"]').getBoundingClientRect();
        const out = [...d.querySelectorAll("section")].filter((el) => {
          const b = el.getBoundingClientRect();
          return b.right > r.right + 1 || b.left < r.left - 1;
        }).map((el) => el.getAttribute("aria-label"));
        // Every field with the longest number one can have in it.
        const long = [...d.querySelectorAll("input")].filter((el) => {
          const was = el.value;
          el.value = "-0.4995";
          el.style.fontWeight = "${bold}";
          const over = el.scrollWidth > el.clientWidth;
          el.style.fontWeight = "";
          el.value = was;
          return over;
        }).map((el) => el.getAttribute("aria-label"));
        // A number's box hangs 5 px past its column, so its digits end where the column does.
        const cols = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
        // The way back to the hexagons is under every table's last number, and inside the page with it.
        const last = Math.max(...[...d.querySelectorAll("input")].map((el) => el.getBoundingClientRect().bottom));
        const back = [...d.querySelectorAll("button")].find((b) => b.textContent.includes("Back to hexagons")).getBoundingClientRect();
        const under = back.top >= last - 1 && back.bottom <= r.bottom + 1;
        return { under, clipped: [...out, ...long], cols, scrolls: grid.scrollWidth > grid.clientWidth + 6 || cdl.right > r.right + 1 };
      })()`);
        if (w === 800 && shots) {
          await page.eval(
            `document.querySelector('#dock-panel [aria-label="Primaries"]').scrollIntoView({ block: "start" })`,
          );
          await Bun.sleep(200);
          await page.shot(join(shots, "numbers-800.png"));
        }
      }
      console.log(`numbers: ${JSON.stringify(cut)}`);
      for (const [w, c] of Object.entries(cut)) {
        expect({ w, clipped: c.clipped, scrolls: c.scrolls, under: c.under }).toEqual({
          w,
          clipped: [],
          scrolls: false,
          under: true,
        });
        // The sections sit side by side where they fit, so a page of one column isn't what passes.
        expect({ w, sideBySide: Number(w) < 800 || c.cols >= 2 }).toEqual({ w, sideBySide: true });
      }
    }, 60_000);

  test("Levels redraws in the new theme's colours with the picture paused", async () => {
    const page = await open(1440, 900, true);
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
    await page.eval(`document.querySelector('#dock-panel [title="Levels"]').click()`);
    const canvas = `document.querySelector('#dock-panel canvas[data-scope="levels"]')`;
    // A sum over the canvas's pixels that the theme's red, green and blue change.
    const sum = `(() => { const c = ${canvas}; const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let t = 0; for (let i = 0; i < d.length; i++) t += d[i] * (i % 4 + 1); return t; })()`;
    await page.until(`${canvas} && ${sum} > 0`);
    await Bun.sleep(500);
    const before = await page.eval<number>(sum);
    await page.eval(`document.documentElement.dataset.theme = "latte"`);
    await Bun.sleep(800);
    const after = await page.eval<number>(sum);
    console.log(`levels canvas sum: mocha ${before}, latte ${after}`);
    expect(after).not.toBe(before);
  }, 60_000);

  test.skipIf(!shots)(
    "every page at 1920 px in Latte and Mocha, and the Levels scope",
    async () => {
      for (const [theme, dark] of [
        ["latte", false],
        ["mocha", true],
      ] as const) {
        const page = await open(1920, 1080, dark);
        await dockShows(page, "Colour");
        await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
        for (const name of await tabs(page, "#dock-panel")) {
          await pick(page, "#dock-panel", name);
          await page.shot(join(shots as string, `${theme}-1920-${name.toLowerCase()}.png`));
        }
        const levels = await page.eval<boolean>(`!!document.querySelector('[title="Levels"]')`);
        if (levels) {
          await page.eval(`document.querySelector('[title="Levels"]').click()`);
          await Bun.sleep(800);
          await page.shot(join(shots as string, `${theme}-1920-levels.png`));
        }
      }
    },
    180_000,
  );
});
