import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page, sideShows } from "./browser.ts";
import { lightOn } from "./scope-light.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The scope on the Colour tab, in the pinned Chrome on the fake (`?fake`):
 * light on the page's own ground in both themes, inside its column, still
 * under the pointer, and another scope fading in unless motion is reduced.
 * With MOCKINGBIRD_SHOTS set to a folder, it saves each scope in both themes.
 */

const NAMES = [
  ["Wave", "waveform"],
  ["Parade", "parade"],
  ["Vector", "vectorscope"],
  ["Levels", "levels"],
] as const;

const canvas = `document.querySelector('canvas[data-scope]')`;
const LIGHT = lightOn(canvas);
const CORNERS = `(() => {
  const c = ${canvas};
  const at = (x, y) => c.getContext("2d").getImageData(x, y, 1, 1).data[3];
  return [at(0, 0), at(c.width - 1, 0), at(0, c.height - 1), at(c.width - 1, c.height - 1)];
})()`;
/** How far the box and the canvas stick out of the column sideways, and what scrolls because of it. */
const FIT = `(() => {
  const c = ${canvas};
  const column = c.closest("section").getBoundingClientRect();
  const out = [c, c.parentElement].map((el) => {
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.round(column.left - r.left), Math.round(r.right - column.right));
  });
  const scrolls = [];
  for (let up = c.parentElement; up; up = up.parentElement)
    if (up.scrollWidth > up.clientWidth && /auto|scroll/.test(getComputedStyle(up).overflowX))
      scrolls.push(up.id || up.className);
  return { out, scrolls, wide: column.right > innerWidth };
})()`;
/** Keeps each fade the scope is given in `window.fades`. */
const FADES = `window.fades = [];
  const animate = HTMLCanvasElement.prototype.animate;
  HTMLCanvasElement.prototype.animate = function (frames, how) {
    if (this.dataset.scope) window.fades.push({ frames, how });
    return animate.call(this, frames, how);
  };`;
const CALM = `const ask = matchMedia.bind(window);
  window.matchMedia = (q) => q.includes("prefers-reduced-motion")
    ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} }
    : ask(q);`;

/** Holds a theme's fade back, as a busy computer does: the timer it's timed by keeps going. */
const LATE = `new MutationObserver(() => {
    if (document.documentElement && "theming" in document.documentElement.dataset)
      for (const fade of document.getAnimations()) fade.playbackRate = 0.01;
  }).observe(document, { subtree: true, attributeFilter: ["data-theming"] });`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the scope", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const load = async (width: number, dark: boolean, first?: string) => {
    const page = await chrome.open("about:blank");
    await page.view({ width, height: 900, dark });
    if (first) await page.first(first);
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  /** The dock on Colour, with the scope drawn from the graded still. */
  const open = async (dark = true, first?: string) => {
    const page = await load(1440, dark, first);
    await dockShows(page, "Colour");
    await drawn(page);
    return page;
  };
  const drawn = async (page: Page) => {
    await page.until(`document.querySelector('img[data-graded="after"]')`);
    await page.until(`${canvas} && ${canvas}.width > 0 && ${LIGHT} > 50`);
  };
  /** Picks a scope, and waits for its picture: `data-scope` says the new kind before it's drawn. */
  const pick = async (page: Page, name: string, kind: string) => {
    const was = await page.eval<string>(
      `${canvas}.dataset.scope === "${kind}" ? "" : ${canvas}.toDataURL()`,
    );
    await page.click(name, "[role=toolbar][aria-label*=scope] button");
    await page.until(
      `${canvas}.dataset.scope === "${kind}" && ${canvas}.toDataURL() !== ${JSON.stringify(was)}`,
    );
  };
  const picture = (page: Page) => page.eval<string>(`${canvas}.toDataURL()`);

  for (const [theme, dark] of [
    ["mocha", true],
    ["latte", false],
  ] as const) {
    test(`each scope draws light on no ground of its own in ${theme}`, async () => {
      const page = await open(dark);
      for (const [name, kind] of NAMES) {
        await pick(page, name, kind);
        await page.until(`${LIGHT} > 50 && !${canvas}.getAnimations().length`);
        expect({ kind, corners: await page.eval(CORNERS) }).toEqual({
          kind,
          corners: [0, 0, 0, 0],
        });
        await shot(page, `scope-${theme}-${kind}`);
      }
    }, 60_000);
  }

  for (const [when, first] of [
    ["", undefined],
    [", though the fade runs late", LATE],
  ] as const) {
    test(`a new theme's fade ends with the scope as that theme draws it${when}`, async () => {
      const [light, page] = [await open(false), await open(true, first)];
      for (const [name, kind] of NAMES) {
        await pick(light, name, kind);
        await light.until(`!("theming" in document.documentElement.dataset)`);
      }
      await pick(page, "Levels", "levels");
      await page.view({ width: 1440, height: 900, dark: false });
      await page.until(`document.documentElement.dataset.theme === "latte"`);
      await page.until(`${canvas}.toDataURL() === ${JSON.stringify(await picture(light))}`);
    }, 60_000);
  }

  // Classic is one theme by day and at night: only the computer says which.
  test("in Classic, nightfall draws the scope as it is at night", async () => {
    const classic = `localStorage.setItem("mockingbird:prefs", '{"theme":"classic"}')`;
    const [night, page] = [await open(true, classic), await open(false, classic)];
    const dark = await picture(night);
    expect((await picture(page)) === dark).toBe(false);
    await page.view({ width: 1440, height: 900, dark: true });
    await page.until(`${canvas}.toDataURL() === ${JSON.stringify(dark)}`);
  }, 60_000);

  test("it stays inside the dock's column at 1440 px", async () => {
    const page = await open();
    expect(await page.eval(FIT)).toEqual({ out: [0, 0], scrolls: [], wide: false });
  }, 60_000);

  test("it stays inside the side panel at 360 px", async () => {
    const page = await load(360, true);
    await page.click("Tabs", "header button");
    await sideShows(page, "Colour");
    await drawn(page);
    for (const [name, kind] of NAMES) {
      await pick(page, name, kind);
      expect({ kind, ...(await page.eval<object>(FIT)) }).toEqual({
        kind,
        out: [0, 0],
        scrolls: [],
        wide: false,
      });
    }
    await page.eval(`${canvas}.scrollIntoView({ block: "center" })`);
    await shot(page, "scope-side-360");
  }, 60_000);

  test("the pointer moving over it changes no pixel", async () => {
    const page = await open();
    await page.until(`!("theming" in document.documentElement.dataset)`);
    const before = await picture(page);
    const b = await page.eval<{ x: number; y: number; w: number; h: number }>(
      `(() => { const r = ${canvas}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
    );
    for (let i = 1; i < 10; i++)
      await page.mouse("move", b.x + (b.w * i) / 10, b.y + (b.h * i) / 10);
    await page.eval(
      "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))",
    );
    expect((await picture(page)) === before).toBe(true);
  }, 60_000);

  test("another scope fades in, and a scope first drawn doesn't", async () => {
    const page = await open(true, FADES);
    expect(await page.eval<number>("window.fades.length")).toBe(0);
    await pick(page, "Parade", "parade");
    await page.until("window.fades.length === 1");
    expect(await page.eval<unknown>("window.fades[0]")).toEqual({
      frames: [{ opacity: 0.25 }, { opacity: 1 }],
      how: { duration: 220, easing: "ease-out" },
    });
  }, 60_000);

  test("with reduced motion another scope doesn't fade", async () => {
    const page = await open(true, `${FADES}\n${CALM}`);
    const wave = await picture(page);
    await pick(page, "Parade", "parade");
    await page.until(`${canvas}.toDataURL() !== ${JSON.stringify(wave)}`);
    expect(await page.eval<number>("window.fades.length")).toBe(0);
  }, 60_000);
});
