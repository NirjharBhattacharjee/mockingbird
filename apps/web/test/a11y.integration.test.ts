import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { scan } from "./axe.ts";
import type { launch } from "./browser.ts";
import { DIALOG, dock, press, SIZES } from "./screens.ts";
import { servePage } from "./serve.ts";

/**
 * Every main screen of the page, on the fake (`?fake`), looked over by axe-core: light and dark,
 * at a desk's width and a phone's.
 */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("accessibility", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(() => close?.());

  const open = async (width: number, height: number, dark: boolean, at: string) => {
    const page = await chrome.open("about:blank");
    await page.view({ width, height, dark });
    await page.goto(`http://127.0.0.1:${server.port}/?fake${at}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };

  test("a button with no name is found", async () => {
    const page = await open(1440, 900, false, "#t2");
    await press("Settings")(page);
    await page.until(DIALOG);
    await page.eval(
      `(() => { const b = document.createElement("button"); b.id = "bare"; b.style.cssText = "width:30px;height:30px"; ${DIALOG}.append(b); })()`,
    );
    const found = await scan(page);
    await page.close();
    expect(found.map((p) => `${p.rule} ${p.at}`)).toEqual(["button-name #bare"]);
  }, 30_000);

  // axe can't tell where the keyboard goes.
  test("Tab goes through the screen, each stop in sight and marked, and comes back round", async () => {
    const page = await open(1440, 900, false, "#t2");
    await dock("Colour", "[aria-label=Clips]")(page);
    // How each control and what's in and round it are drawn, so any change with focus counts.
    await page.eval(`(() => {
      const still = document.createElement("style");
      still.textContent = "*, *::before, *::after { transition: none !important }";
      document.head.append(still);
      window.stops = new Map();
      window.drawn = (e) => [e.parentElement, e, ...e.querySelectorAll("*")].flatMap((x) =>
        [null, "::before", "::after"].map((part) => {
          const c = getComputedStyle(x, part);
          // An outline or a border that isn't drawn still changes colour with focus.
          const line = c.outlineStyle === "none" ? "" : c.outline;
          const edge = parseFloat(c.borderWidth) ? c.borderColor : "";
          return [c.boxShadow, line, edge, c.backgroundColor].join();
        })).join(";");
    })()`);
    const seen = new Set<number>();
    const bad: string[] = [];
    let last = -1;
    let round = false;
    for (let n = 0; n < 300; n++) {
      await page.key("Tab");
      const stop = await page.eval<{ id: number; name: string; ok: boolean } | null>(`(() => {
        const e = document.activeElement;
        if (!e || e === document.body) return null;
        if (!stops.has(e)) stops.set(e, stops.size);
        const r = e.getBoundingClientRect();
        const inSight = r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
        const id = stops.get(e);
        // Tab goes through a video's own controls, which Chrome draws and marks, with the video
        // the active element all along. Focused again it would start from the first of them.
        if (e.tagName === "VIDEO") return { id, name: "VIDEO", ok: inSight };
        const focused = drawn(e);
        e.blur();
        const marked = drawn(e) !== focused;
        e.focus({ preventScroll: true });
        return {
          id,
          name: e.tagName + " " + (e.ariaLabel || e.id || e.innerText?.slice(0, 40)),
          ok: inSight && marked,
        };
      })()`);
      if (!stop) continue; // the page's own edge, before it goes round
      if (stop.id === last) continue; // still in the video
      last = stop.id;
      round = seen.size > 1 && stop.id === 0;
      if (round) break;
      seen.add(stop.id);
      if (!stop.ok) bad.push(stop.name);
    }
    await page.close();
    expect(bad).toEqual([]);
    // Back at the first stop: nothing on the way kept the keyboard.
    expect(round).toBe(true);
    // A row of tabs or of choices, such as the looks, is one stop: the arrows go along it.
    expect(seen.size).toBeGreaterThan(60);
  }, 60_000);

  for (const { width, height, screens } of SIZES) {
    for (const { name, at, go, within } of screens) {
      for (const dark of [false, true]) {
        test(`${name} at ${width} px, ${dark ? "dark" : "light"}`, async () => {
          const page = await open(width, height, dark, at);
          await go?.(page);
          const found = await scan(page, within);
          await page.close();
          expect(found).toEqual([]);
        }, 30_000);
      }
    }
  }
});
