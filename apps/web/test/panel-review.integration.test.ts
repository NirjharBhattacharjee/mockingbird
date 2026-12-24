import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page, sideShows } from "./browser.ts";

/**
 * The Review tab on the in-page fake server in the pinned headless Chrome
 * (#559): the newest version is marked and the Keep banner is in sight in the
 * default dock, and the chips' text reads at 4.5:1 in every theme.
 */

/** Each chip's text colour against its tint over the surface it sits on, as the browser draws them. */
const CHIPS = `(() => {
  const px = (c) => {
    const k = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    return (fill) => { k.clearRect(0, 0, 1, 1); for (const f of fill) { k.fillStyle = f; k.fillRect(0, 0, 1, 1); } return [...k.getImageData(0, 0, 1, 1).data]; };
  };
  const draw = px();
  const lin = (v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const surface = (el) => { const under = []; for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; under.unshift(b); if (!/\\/|rgba\\(.*, 0\\)|transparent/.test(b)) break; } return under; };
  return [...document.querySelectorAll("span")]
    .filter((s) => ["Latest", "In the video"].includes(s.textContent.trim()) && s.getBoundingClientRect().width > 0)
    .map((s) => {
      const bg = draw(surface(s.parentElement).concat(getComputedStyle(s).backgroundColor));
      const fg = draw(surface(s.parentElement).concat(getComputedStyle(s).backgroundColor, getComputedStyle(s).color));
      const [a, b] = [lum(bg), lum(fg)].sort((x, y) => y - x);
      return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
    });
})()`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the Review tab (integration)", () => {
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
  /** The fake's second thread, with the dock open on Review at its default height, or shut with Review picked in the side panel. */
  const open = async (dock = true): Promise<Page> => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    const saved = JSON.stringify({ layout: { dock, tab: "review" } });
    await page.eval(`localStorage.setItem("mockingbird:prefs", ${JSON.stringify(saved)})`);
    await page.eval("window.stale = true; location.reload()");
    await page.until(`!window.stale && document.documentElement.dataset.ready === "true"`);
    const where = dock ? "#dock-panel" : "#review-panel";
    await page.until(`document.querySelector('${where} [aria-label="What changed"] > li')`);
    if (!dock) await sideShows(page, "Review");
    // The chips are History's (#666).
    await page.click("History", `${where} button`);
    return page;
  };

  test("the newest version is marked, and the Keep banner shows without scrolling the dock", async () => {
    const page = await open();
    expect(await page.eval<string>(`document.querySelector("#dock-panel").innerText`)).toContain(
      "Latest",
    );
    const fits = await page.eval<boolean>(`(() => {
      const dock = document.querySelector("#dock-panel").getBoundingClientRect();
      const keep = [...document.querySelectorAll("#dock-panel button")].find((b) => b.innerText === "Keep this version");
      return !!keep && keep.getBoundingClientRect().bottom <= dock.bottom;
    })()`);
    expect(fits).toBe(true);
  }, 30_000);

  test.each([
    ["in the dock", true, "#dock-panel"],
    ["in the side panel", false, "#review-panel"],
  ])(
    "the chips' text reads at 4.5:1 in every theme, %s",
    async (_, dock, where) => {
      const page = await open(dock);
      // Kept, the newest version is the one in the video too, so both chips show.
      await page.click("Keep this version", `${where} button`);
      await page.click("Keep it", '[role="dialog"] button');
      await page.until(`document.querySelector("${where}").innerText.includes("In the video")`);
      for (const theme of ["latte", "frappe", "macchiato", "mocha"]) {
        await page.eval(`document.documentElement.dataset.theme = "${theme}"`);
        const ratios = await page.eval<number[]>(CHIPS);
        expect(ratios.length).toBeGreaterThanOrEqual(2);
        for (const r of ratios) expect([theme, r >= 4.5]).toEqual([theme, true]);
      }
    },
    30_000,
  );
});
