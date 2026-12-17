import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, dockShows, launch, type Page, sideShows } from "./browser.ts";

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

/** How wide each colour wheel's master slider track is, in px. */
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
  let server: ReturnType<typeof Bun.serve>;
  const shots = process.env.MOCKINGBIRD_SHOTS;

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
    if (shots) mkdirSync(shots, { recursive: true });
  });
  afterAll(async () => {
    try {
      await chrome?.close();
    } finally {
      server?.stop(true);
    }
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
      `[...document.querySelectorAll('${where} [aria-label="Colour controls"] [role="tab"]')].map((t) => t.textContent.trim())`,
    );
  const pick = async (page: Page, where: string, name: string) => {
    await page.click(name, `${where} [aria-label="Colour controls"] [role="tab"]`);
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
        if (name === "Wheels") tracks = await page.eval(TRACKS);
      }
      console.log(`wheel master tracks at ${width}: ${tracks.join(", ")} px`);
      // Each wheel's master slider has room to be dragged.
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

  test("in a 360 px side panel nothing is cut off, the picture is on top and Save grade at the bottom", async () => {
    const page = await open(1440, 900);
    await sideShows(page, "Colour");
    await page.eval(
      `document.querySelector("#review-panel").parentElement.style.setProperty("--review", "360px")`,
    );
    await page.until(`document.querySelector("#review-panel [aria-label='Clips']")`);
    const cut: Record<string, unknown> = {};
    for (const name of await tabs(page, "#review-panel")) {
      await pick(page, "#review-panel", name);
      cut[name] = await page.eval(CUT);
      if (shots) await page.shot(join(shots, `side-360-${name.toLowerCase()}.png`));
    }
    // Numbers open on Wheels: its tables (wheel R G B, zone a b, the CDL) fit too.
    await pick(page, "#review-panel", "Wheels");
    await page.eval(`document.querySelector("#review-panel details").open = true`);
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
        const levels = await page.eval<boolean>(
          `!!document.querySelector('[aria-label="Levels"], [aria-label="Histogram"]')`,
        );
        if (levels) {
          await page.eval(
            `document.querySelector('[aria-label="Levels"], [aria-label="Histogram"]').click()`,
          );
          await Bun.sleep(800);
          await page.shot(join(shots as string, `${theme}-1920-levels.png`));
        }
      }
    },
    180_000,
  );
});
