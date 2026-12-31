import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page, SETTLED, sideShows } from "./browser.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The Curves page's two fields of pixels, used with a real mouse and keyboard in the pinned Chrome
 * on the fake (`?fake`): each is one control over a canvas, which draws only while something on it
 * moves.
 */

type Op = { grade: Record<string, string> | null };
type Box = { x: number; y: number; w: number; h: number };
const field = (name: string) =>
  `document.querySelector('[role="application"][aria-label^="${name} curve"]')`;
const input = (name: string) => `document.querySelector('[aria-label="${name} curve points"]')`;
const value = (page: Page, name: string) => page.eval<string>(`${input(name)}.value`);
const pairs = (text: string) => text.split(" ").map((p) => p.split("/").map(Number));
const box = (page: Page, name: string) =>
  page.eval<Box>(
    `(() => { const b = ${field(name)}.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })()`,
  );
/** Where a point shows: on a pixel's middle at both ends, held to the field. `off` is its height. */
const at = (b: Box, x: number, off: number): [number, number] => {
  const cell = b.h / 41;
  const held = Math.min(0.5, Math.max(-0.5, off));
  return [b.x + cell / 2 + x * (b.w - cell), b.y + cell / 2 + (0.5 - held) * (b.h - cell)];
};
const drawn = (page: Page) =>
  page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the curves", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async ({ side = false, calm = false } = {}) => {
    const page = await chrome.open("about:blank");
    // Counts the frames the page asks for, and notes the squares it draws when asked to.
    await page.first(`(() => {
      const raf = requestAnimationFrame.bind(window);
      window.frames_ = 0;
      window.requestAnimationFrame = (f) => { window.frames_++; return raf(f); };
      const fill = CanvasRenderingContext2D.prototype.fillRect;
      CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
        if (window.squares_ && w === h) window.squares_.push([x + w / 2, y + h / 2, w]);
        return fill.call(this, x, y, w, h);
      };
    })()`);
    if (calm)
      await page.first(`(() => {
        const match = window.matchMedia.bind(window);
        window.matchMedia = (q) => {
          const m = match(q);
          if (q.includes("reduced-motion")) Object.defineProperty(m, "matches", { value: true });
          return m;
        };
      })()`);
    // Colour is a tab of the side panel only below 1024 px, where that's the window's width.
    await page.view({ width: side ? 360 : 1440, height: 1000, dark: true });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    const where = side ? "#review-panel" : "#dock-panel";
    if (side) await page.click("Tabs", "header button");
    await (side ? sideShows : dockShows)(page, "Colour");
    await page.click("Curves", `${where} [role="tab"][data-view]`);
    await page.until(field("Luma"));
    await page.until(SETTLED);
    await page.eval("window.fakeGradeOps = []");
    await page.eval(`${field("Luma")}.scrollIntoView({ block: "center" })`);
    await Bun.sleep(300);
    return page;
  };
  /** Presses at `from`, goes `by` in three moves and lets go. */
  const drag = async (page: Page, [x, y]: [number, number], by: [number, number] = [0, 0]) => {
    await page.mouse("move", x, y);
    await page.mouse("down", x, y);
    if (by[0] || by[1])
      for (const t of [0.3, 0.6, 1]) await page.mouse("move", x + by[0] * t, y + by[1] * t);
    await page.mouse("up", x + by[0], y + by[1]);
    await drawn(page);
  };
  const type = async (page: Page, name: string, text: string) => {
    await page.eval(`${input(name)}.select()`);
    await page.type(`[aria-label="${name} curve points"]`, text);
    await page.key("Enter");
    await drawn(page);
    expect(await value(page, name)).toBe(text);
  };
  const press = async (page: Page, key: string, shiftKey = false) => {
    for (const kind of ["keydown", "keyup"])
      await page.eval(
        `document.activeElement.dispatchEvent(new KeyboardEvent("${kind}", { bubbles: true, cancelable: true, key: "${key}", shiftKey: ${shiftKey} }))`,
      );
    await drawn(page);
  };
  /** Waits for it to go a second without asking for a frame, however slow the machine is. */
  const rested = async (page: Page) => {
    const asked = () => page.eval<number>("window.frames_");
    const until = Date.now() + 20_000;
    for (let before = await asked(); ; ) {
      await Bun.sleep(1_000);
      const now = await asked();
      if (now === before) return;
      if (Date.now() > until) throw new Error("it never stops asking for frames");
      before = now;
    }
  };

  test("untouched, both fields are level, the same size, and say No change", async () => {
    const page = await open();
    const light = await box(page, "Luma");
    const colour = await box(page, "Hue/hue");
    expect(colour.y).toBeCloseTo(light.y, 0);
    expect(colour.w).toBeCloseTo(light.w, 0);
    expect(colour.h).toBeCloseTo(light.h, 0);
    expect(light.h).toBeCloseTo(164, 0);
    expect(light.w).toBeGreaterThan(200);
    expect(colour.x).toBeGreaterThan(light.x + light.w);
    for (const name of ["Luma", "Hue/hue"])
      expect(
        await page.eval<string[]>(`[${input(name)}.value, ${input(name)}.placeholder]`),
      ).toEqual(["", "No change"]);
    await shot(page, "curves-rest");
  }, 60_000);

  test("a new light point dragged up goes above its diagonal by as far as it was dragged", async () => {
    const page = await open();
    const b = await box(page, "Luma");
    await drag(page, at(b, 0.5, 0), [0, -30]);
    const ps = pairs(await value(page, "Luma"));
    expect(ps).toHaveLength(3);
    const [x, y] = ps[1] as [number, number];
    expect(x).toBeCloseTo(0.5, 1);
    expect(Math.abs(y - x - 30 / b.h)).toBeLessThan(0.02);
    await shot(page, "curves-light");
  }, 60_000);

  test("a press on a point that doesn't move changes nothing, also past the field's edge", async () => {
    const page = await open();
    const b = await box(page, "Luma");
    await drag(page, at(b, 0, 0));
    await drag(page, at(b, 1, 0));
    expect(await value(page, "Luma")).toBe("");
    // 0.7 above no change, so it shows at the top.
    const typed = "0/0 0.2/0.9 1/1";
    await type(page, "Luma", typed);
    const [x, y] = at(b, 0.2, 0.7);
    await drag(page, [x, y]);
    expect(await value(page, "Luma")).toBe(typed);
    await drag(page, [x + 4, y + 5]);
    expect(await value(page, "Luma")).toBe(typed);
  }, 60_000);

  test("left and right keep a light point's height, and up changes it", async () => {
    const page = await open();
    await type(page, "Luma", "0/0 0.4/0.6 1/1");
    const b = await box(page, "Luma");
    await drag(page, at(b, 0.4, 0.2));
    await page.eval(`${field("Luma")}.focus()`);
    const point = async () => pairs(await value(page, "Luma"))[1] as [number, number];
    await page.key("ArrowRight");
    await drawn(page);
    let [x, y] = await point();
    expect(x).toBeCloseTo(0.41, 3);
    expect(y - x).toBeCloseTo(0.2, 2);
    await press(page, "ArrowLeft", true);
    [x, y] = await point();
    expect(x).toBeCloseTo(0.31, 3);
    expect(y - x).toBeCloseTo(0.2, 2);
    await press(page, "ArrowUp", true);
    [x, y] = await point();
    expect(x).toBeCloseTo(0.31, 3);
    expect(y - x).toBeCloseTo(0.3, 2);
  }, 60_000);

  test("sideways and back a point at the top is where it was, and typing leaves none picked", async () => {
    const page = await open();
    await type(page, "Luma", "0/0 0.8/1 1/1");
    await page.eval(`${field("Luma")}.focus()`);
    // The first bracket picks the left end, the second the point after it.
    await press(page, "]");
    await press(page, "]");
    await press(page, "ArrowRight", true);
    expect(await value(page, "Luma")).toBe("0/0 0.9/1 1/1");
    await press(page, "ArrowLeft", true);
    expect(await value(page, "Luma")).toBe("0/0 0.8/1 1/1");
    // The second point is the right end now, and isn't the one the next key moves.
    await type(page, "Luma", "0/0.1 1/1");
    await page.eval(`${field("Luma")}.focus()`);
    await press(page, "ArrowUp");
    expect(await value(page, "Luma")).toBe("0/0.11 1/1");
  }, 60_000);

  test("Hue/sat's two ends move together", async () => {
    const page = await open();
    await page.click("Hue/sat", "#dock-panel [aria-label='Secondary curve'] button");
    await page.until(input("Hue/sat"));
    const b = await box(page, "Hue/sat");
    await drag(page, at(b, 0, 0), [0, 30]);
    const [first, last] = pairs(await value(page, "Hue/sat")) as [
      [number, number],
      [number, number],
    ];
    expect([first[0], last[0]]).toEqual([0, 1]);
    expect(first[1]).toBe(last[1]);
    expect(Math.abs(first[1] - (0.5 - 30 / b.h))).toBeLessThan(0.02);
    await shot(page, "curves-colour");
  }, 60_000);

  test("a double-click takes a point off", async () => {
    const page = await open();
    await type(page, "Luma", "0/0 0.5/0.7 1/1");
    const [x, y] = at(await box(page, "Luma"), 0.5, 0.2);
    await drag(page, [x, y]);
    await drag(page, [x, y]);
    await page.eval(
      `${field("Luma")}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: ${x}, clientY: ${y} }))`,
    );
    await drawn(page);
    expect(await value(page, "Luma")).toBe("");
  }, 60_000);

  test("a changed curve's button is marked and says so, and one drag is one change", async () => {
    const page = await open();
    const button = (name: string) =>
      page.eval<{ said: boolean; marked: boolean }>(`(() => {
        const b = [...document.querySelectorAll('#dock-panel [aria-label="Curve"] button')].find((e) => e.textContent.startsWith("${name}"));
        const marked = [...b.querySelectorAll("*")].some((e) => e.offsetWidth === 3 && e.offsetHeight === 3)
          || getComputedStyle(b, "::after").width === "3px";
        return { said: b.textContent.includes("changed"), marked };
      })()`);
    expect(await button("Luma")).toEqual({ said: false, marked: false });
    await drag(page, at(await box(page, "Luma"), 0.5, 0), [20, -30]);
    expect(await button("Luma")).toEqual({ said: true, marked: true });
    expect(await button("Red")).toEqual({ said: false, marked: false });
    const curve = await value(page, "Luma");
    expect(await page.eval<Op[]>("window.fakeGradeOps")).toEqual([]);
    await page.click("Save grade", "#dock button");
    await page.until("window.fakeGradeOps.length === 1");
    await page.until(SETTLED);
    await Bun.sleep(300);
    const ops = await page.eval<Op[]>("window.fakeGradeOps");
    expect(ops.map((o) => o.grade)).toEqual([{ curve }]);
  }, 60_000);

  test("it draws while something moves, and at rest asks for no frames", async () => {
    const page = await open();
    await page.mouse("move", 600, 200);
    await rested(page);
    const before = await page.eval<number>("window.frames_");
    await drag(page, at(await box(page, "Luma"), 0.5, 0), [0, -30]);
    await page.mouse("move", 600, 200);
    expect(await page.eval<number>("window.frames_")).toBeGreaterThan(before);
    await rested(page);
  }, 60_000);

  test("with reduced motion pixels light up but none moves", async () => {
    /** How many of the squares drawn over a drag and after are off the grid the rest are on. */
    const strayed = async (calm: boolean) => {
      const page = await open({ calm });
      const b = await box(page, "Luma");
      await page.eval("window.squares_ = []");
      await drag(page, at(b, 0.3, 0), [60, -30]);
      for (let n = 0; n < 5; n++) await drawn(page);
      return page.eval<{ drawn: number; off: number }>(`(() => {
        // The pixels are the size drawn most often: points and the palette's own are others.
        const sizes = new Map();
        for (const [, , w] of window.squares_) sizes.set(w, (sizes.get(w) ?? 0) + 1);
        const size = [...sizes].sort((a, b) => b[1] - a[1])[0][0];
        const pixels = window.squares_.filter((s) => s[2] === size);
        // Across, a pixel is a whole number of cells from any other. The line's own sit on the
        // line, so how far down one is says nothing.
        const grid = new Map();
        const key = ([x]) => (((x % 4) + 4) % 4).toFixed(2);
        for (const p of pixels) grid.set(key(p), (grid.get(key(p)) ?? 0) + 1);
        const most = Math.max(...grid.values());
        return { drawn: pixels.length, off: pixels.length - most };
      })()`);
    };
    const moving = await strayed(false);
    expect(moving.off).toBeGreaterThan(0);
    const calm = await strayed(true);
    expect(calm.drawn).toBeGreaterThan(0);
    expect(calm.off).toBe(0);
  }, 60_000);

  test("in a 360 px panel nothing scrolls sideways", async () => {
    const page = await open({ side: true });
    for (const name of ["Luma", "Hue/hue"]) {
      const over = await page.eval<string[]>(`(() => {
        const out = [];
        for (let e = ${field(name)}.parentElement; e; e = e.parentElement) {
          const scrolls = e === document.documentElement || /auto|scroll/.test(getComputedStyle(e).overflowX);
          if (scrolls && e.scrollWidth > e.clientWidth) out.push(e.tagName + "#" + e.id + " " + (e.scrollWidth - e.clientWidth));
        }
        return out;
      })()`);
      expect(over).toEqual([]);
      const b = await box(page, name);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(360);
    }
    await shot(page, "curves-360");
  }, 60_000);
});
