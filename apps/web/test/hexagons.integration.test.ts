import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { scan } from "./axe.ts";
import { dockShows, type launch, type Page, SETTLED, sideShows } from "./browser.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The Hex page's honeycomb, used with a real mouse and keyboard in the pinned Chrome on the fake
 * (`?fake`): every hexagon is a control of its own over one canvas, which draws only while
 * something on it moves.
 */

type Op = { grade: Record<string, number> | null };
const hex = (name: string) => `document.querySelector('[data-wheel="${name}"]')`;
const said = (page: Page, name: string) =>
  page.eval<string>(`${hex(name)}.getAttribute("aria-valuetext")`);
const box = (page: Page, name: string) =>
  page.eval<{ x: number; y: number; w: number; r: number }>(
    `(() => { const b = ${hex(name)}.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, r: b.height / 2 }; })()`,
  );
const drawn = (page: Page) =>
  page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);
/** The three numbers of "R 1, G 1, B 1". */
const rgb = (text: string) => text.match(/-?[\d.]+/g)?.map(Number) as [number, number, number];
const CANVAS = `document.querySelector('[role="group"][aria-label="Colour"] canvas')`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the honeycomb", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async (id = "t2", side = false) => {
    const page = await chrome.open("about:blank");
    // Counts the frames the page asks for.
    await page.first(
      `(() => { const raf = requestAnimationFrame.bind(window); window.frames_ = 0; window.requestAnimationFrame = (f) => { window.frames_++; return raf(f); }; })()`,
    );
    await page.view({ width: 1440, height: 1000, dark: true });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#${id}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    const where = side ? "#review-panel" : "#dock-panel";
    await (side ? sideShows : dockShows)(page, "Colour");
    if (side)
      await page.eval(
        `document.querySelector("#review-panel").parentElement.style.setProperty("--review", "360px")`,
      );
    await page.click("Hex", `${where} [aria-label="Colour controls"] [role="tab"]`);
    await page.until(hex("gain"));
    if (id === "t2") await page.until(SETTLED);
    await page.eval("window.fakeGradeOps = []");
    await page.eval(`${hex("highlights")}.scrollIntoView({ block: "center" })`);
    await Bun.sleep(300);
    return page;
  };
  const drag = async (page: Page, name: string, u: number, v: number) => {
    const b = await box(page, name);
    await page.mouse("move", b.x, b.y);
    await page.mouse("down", b.x, b.y);
    for (const t of [0.3, 0.6, 1]) await page.mouse("move", b.x + u * b.r * t, b.y - v * b.r * t);
    await page.mouse("up", b.x + u * b.r, b.y - v * b.r);
    await drawn(page);
  };

  test("a drag adds the colour it's dragged to, stops at the side, and moves no other", async () => {
    const page = await open();
    // Up is red, down to the left is green, and to the right of that is blue.
    for (const [u, v, most] of [
      [0, 0.6, 0],
      [-0.5, -0.3, 1],
      [0.5, -0.3, 2],
    ] as const) {
      await drag(page, "gain", u, v);
      const c = rgb(await said(page, "gain"));
      expect(c.indexOf(Math.max(...c))).toBe(most);
    }
    // Well past the side it's held at it, still the same way.
    await drag(page, "gain", 0, 0.9);
    const top = await said(page, "gain");
    await drag(page, "gain", 0, 2.5);
    expect(rgb(await said(page, "gain"))[0]).toBeGreaterThanOrEqual(rgb(top)[0]);
    expect(await page.eval<string>(`${hex("gain")}.getAttribute("aria-valuenow")`)).toBe("100");
    expect(await said(page, "gamma")).toBe("R 1, G 1, B 1");
    // The zones': up is Oklab's red, which is a and some b.
    await drag(page, "shadows", 0, 0.6);
    const [a, b] = rgb(await said(page, "shadows"));
    expect(a).toBeGreaterThan(0.04);
    expect(b / a).toBeCloseTo(Math.tan((29.23 * Math.PI) / 180), 1);
    await shot(page, "hexagons-set");
  }, 60_000);

  test("a press in the gap between two does nothing; held in the middle the cursor goes", async () => {
    const page = await open();
    const [lift, gamma] = [await box(page, "lift"), await box(page, "gamma")];
    const x = (lift.x + gamma.x) / 2;
    await page.mouse("move", x, lift.y);
    await page.mouse("down", x, lift.y);
    await page.mouse("move", x + 20, lift.y);
    await page.mouse("up", x + 20, lift.y);
    // The corner of a hexagon's own box is outside it too.
    const at = `document.elementFromPoint(${lift.x - lift.w / 2 + 2}, ${lift.y - lift.r + 4})`;
    expect(await page.eval<boolean>(`!${at}?.closest("[data-wheel]")`)).toBe(true);
    for (const n of ["lift", "gamma"])
      expect(rgb(await said(page, n))[0]).toBe(n === "lift" ? 0 : 1);

    const cursor = `getComputedStyle(${hex("lift")}).cursor`;
    expect(await page.eval<string>(cursor)).toContain("svg");
    await page.mouse("move", lift.x, lift.y);
    await page.mouse("down", lift.x, lift.y);
    expect(await page.eval<string>(cursor)).toBe("none");
    await page.mouse("up", lift.x, lift.y);
    expect(await page.eval<string>(cursor)).toContain("svg");
  }, 60_000);

  test("Shift drags a tenth as far, a double-click centres it and keeps its brightness", async () => {
    const page = await open();
    const b = await box(page, "gain");
    const shift = (type: string, x: number, y: number) =>
      page.eval(
        `${hex("gain")}.dispatchEvent(new PointerEvent("${type}", { bubbles: true, pointerId: 1, button: 0, buttons: 1, shiftKey: true, clientX: ${x}, clientY: ${y} }))`,
      );
    // A real press first, for a pointer the page can hold; Shift from there on.
    await page.mouse("move", b.x, b.y - 20);
    await page.mouse("down", b.x, b.y - 20);
    await drawn(page);
    const from = rgb(await said(page, "gain"))[0] - 1;
    await shift("pointermove", b.x, b.y - 20);
    await shift("pointermove", b.x, b.y - 40);
    await drawn(page);
    const to = rgb(await said(page, "gain"))[0] - 1;
    expect(to / from).toBeCloseTo(1.1, 1);
    await page.mouse("up", b.x, b.y - 20);

    await page.eval(
      `${hex("gain")}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: ${b.x}, clientY: ${b.y} }))`,
    );
    await drawn(page);
    expect(await said(page, "gain")).toBe("R 1, G 1, B 1");
  }, 60_000);

  test("the keyboard reaches each one, moves it, and shows a ring in its shape", async () => {
    const page = await open();
    await page.eval(`${hex("lift")}.focus()`);
    await page.key("Tab");
    const on = () => page.eval<string>(`document.activeElement.getAttribute("data-wheel")`);
    expect(await on()).toBe("gamma");
    const ring = (n: string) =>
      page.eval<string>(`getComputedStyle(${hex(n)}.parentElement.querySelector("svg")).opacity`);
    expect([await ring("gamma"), await ring("lift")]).toEqual(["1", "0"]);
    await shot(page, "hexagons-focus");
    await page.key("ArrowRight");
    await drawn(page);
    // To the right is between blue and magenta: more blue, and less green.
    const [r, g, blue] = rgb(await said(page, "gamma"));
    expect(blue).toBeGreaterThan(r);
    expect(g).toBeLessThan(r);
    const press = async (key: string, more = "") => {
      await page.eval(
        `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "${key}"${more} }))`,
      );
      await drawn(page);
    };
    const step = blue - 1;
    await press("Delete");
    expect(await said(page, "gamma")).toBe("R 1, G 1, B 1");
    await press("ArrowRight", ", shiftKey: true");
    expect((rgb(await said(page, "gamma"))[2] - 1) / step).toBeCloseTo(10, -1);
    for (let n = 1; n < 6; n++) await page.key("Tab");
    expect(await on()).toBe("highlights");
  }, 60_000);

  test("a saved puck past the side opens with its own numbers, and nothing's unsaved", async () => {
    const page = await open();
    const type = async (label: string, value: string) => {
      const field = `[aria-label="${label}"]`;
      await page.eval(`document.querySelector(${JSON.stringify(field)}).select()`);
      await page.type(field, value);
      await page.key("Enter");
      await drawn(page);
    };
    await page.click("Show", "#dock-panel button");
    // The keyboard goes with the button, there and back.
    const held = () => page.eval<string>("document.activeElement.textContent.trim()");
    expect(await held()).toBe("Back to hexagons");
    // The corner of the zone's square, which no hexagon reaches.
    await type("Shadows green to red", "0.1");
    await type("Shadows blue to yellow", "-0.1");
    await shot(page, "hexagons-numbers");
    await page.click("Save grade", "#dock button");
    await page.until("window.fakeGradeOps.length === 1");
    const saved = (await page.eval<Op[]>("window.fakeGradeOps"))[0];
    expect(saved?.grade).toEqual({ shadowA: 0.1, shadowB: -0.1 });
    await page.until(SETTLED);

    await page.click("Back to hexagons", "#dock-panel button");
    await page.until(hex("shadows"));
    expect(await held()).toBe("Show numbers");
    await page.click("Basic", '#dock-panel [role="tab"]');
    await page.click("Hex", '#dock-panel [role="tab"]');
    await page.until(hex("shadows"));
    const b = await box(page, "shadows");
    await page.mouse("move", b.x, b.y);
    await Bun.sleep(300);
    expect(await said(page, "shadows")).toBe("a 0.1, b -0.1");
    expect(await page.eval<string>(`document.querySelector("#dock").textContent`)).not.toContain(
      "Unsaved",
    );
    // A nudge starts from where it shows, on the side.
    await page.eval(`${hex("shadows")}.focus()`);
    await page.key("ArrowLeft");
    await drawn(page);
    const [a, blue] = rgb(await said(page, "shadows"));
    expect(Math.hypot(a, blue)).toBeLessThan(0.1);
  }, 60_000);

  test("at rest it asks for no frames, and a new theme is painted without a touch", async () => {
    const page = await open();
    await drag(page, "lift", 0.3, 0.3);
    await page.mouse("move", 600, 200);
    await Bun.sleep(2_500);
    const asked = () => page.eval<number>("window.frames_");
    const before = await asked();
    await Bun.sleep(1_000);
    expect((await asked()) - before).toBe(0);
    const picture = `${CANVAS}.toDataURL()`;
    const dark = await page.eval<string>(picture);
    await page.eval(`document.documentElement.dataset.theme = "latte"`);
    await Bun.sleep(300);
    expect(await page.eval<string>(picture)).not.toBe(dark);
    // Every control has a name and a size a finger can hit, and every word its contrast.
    expect(await scan(page, "#dock-panel [role=tabpanel]")).toEqual([]);
  }, 60_000);

  test("in a 360 px panel it's as wide as there's room for, over its rows, and drags the same", async () => {
    const page = await open("t2", true);
    const at = await page.eval<{
      left: number;
      right: number;
      bottom: number;
      rows: number;
    }>(`(() => {
      const of = (n) => document.querySelector('#review-panel [data-wheel="' + n + '"]').getBoundingClientRect();
      const rows = document.querySelector('#review-panel section[aria-label="Brightness"]').getBoundingClientRect();
      const p = document.querySelector("#review-panel").getBoundingClientRect();
      return { left: of("lift").left - p.left, right: p.right - of("offset").right, bottom: of("shadows").bottom, rows: rows.top };
    })()`);
    expect(at.left).toBeGreaterThanOrEqual(16);
    expect(at.right).toBeGreaterThanOrEqual(16);
    expect(at.left + at.right).toBeLessThan(80);
    expect(at.rows).toBeGreaterThan(at.bottom);
    expect(await page.eval<string>(`getComputedStyle(${hex("lift")}).touchAction`)).toBe("none");
    await drag(page, "gain", 0, 0.465);
    // Half way up is half of the way to red, at any size.
    expect(await page.eval<string>(`${hex("gain")}.getAttribute("aria-valuenow")`)).toBe("50");
    await shot(page, "hexagons-360");
  }, 60_000);

  test("while the agent works they can't be moved or reached", async () => {
    const page = await open("t1");
    await page.until(`${hex("gain")}.getAttribute("aria-disabled") === "true"`);
    const was = await said(page, "gain");
    await drag(page, "gain", 0, 0.6);
    expect(await said(page, "gain")).toBe(was);
    expect(await page.eval<number>(`${hex("gain")}.tabIndex`)).toBe(-1);
  }, 60_000);
});
