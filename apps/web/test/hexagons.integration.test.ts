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
    // Colour is a tab of the side panel only below 1024 px, where that's the window's width.
    await page.view({ width: side ? 360 : 1440, height: 1000, dark: true });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#${id}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    const where = side ? "#review-panel" : "#dock-panel";
    if (side) await page.click("Tabs", "header button");
    await (side ? sideShows : dockShows)(page, "Colour");
    await page.click("Hex", `${where} [role="tab"][data-view]`);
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

  const press = async (page: Page, key: string, more = "") => {
    await page.eval(
      `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "${key}"${more} }))`,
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
  /** Pointer events by hand, for Shift and for a second finger. */
  const point = (page: Page, name: string, type: string, x: number, y: number, more = "") =>
    page.eval(
      `${hex(name)}.dispatchEvent(new PointerEvent("${type}", { bubbles: true, pointerId: 1, button: 0, buttons: 1, clientX: ${x}, clientY: ${y}${more} }))`,
    );
  const type = async (page: Page, label: string, value: string) => {
    const field = `[aria-label="${label}"]`;
    await page.eval(`document.querySelector(${JSON.stringify(field)}).select()`);
    await page.type(field, value);
    await page.key("Enter");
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
    // To the right is a flat side, nearer than the corner above.
    await drag(page, "gain", 2.5, 0);
    expect(await page.eval<string>(`${hex("gain")}.getAttribute("aria-valuenow")`)).toBe("87");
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

  test("Shift drags a tenth as far, and let go it carries on from there", async () => {
    const page = await open();
    const b = await box(page, "gain");
    const shift = (type: string, x: number, y: number) =>
      point(page, "gain", type, x, y, ", shiftKey: true");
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
    // Shift let go, the pointer is 20 px from the puck, which doesn't jump to it.
    await point(page, "gain", "pointermove", b.x, b.y - 40);
    await point(page, "gain", "pointermove", b.x, b.y - 41);
    await drawn(page);
    const on = rgb(await said(page, "gain"))[0] - 1;
    expect(on / from).toBeGreaterThan(to / from);
    expect(on / from).toBeLessThan(1.25);
    // A second finger, on another hexagon, moves neither.
    const other = await box(page, "lift");
    await point(page, "lift", "pointerdown", other.x, other.y - 20, ", pointerId: 7");
    await point(page, "lift", "pointermove", other.x, other.y - 30, ", pointerId: 7");
    await drawn(page);
    expect(await said(page, "lift")).toBe("R 0, G 0, B 0");
    expect(rgb(await said(page, "gain"))[0] - 1).toBeCloseTo(on, 6);
    await page.mouse("up", b.x, b.y - 20);
  }, 60_000);

  test("a drag and a double-click keep how bright it is, right up at the end of its range", async () => {
    const page = await open();
    await page.click("Show", "#dock-panel button");
    for (const c of ["red", "green", "blue"]) await type(page, `Lift ${c}`, "0.9");
    await page.click("Back to hexagons", "#dock-panel button");
    await page.until(hex("lift"));
    // Round the edge, where one of the three is always cut off at the end, and to the middle.
    const b = await box(page, "lift");
    await page.mouse("down", b.x, b.y - b.r * 0.8);
    for (let n = 1; n <= 12; n++) {
      const a = (n / 12) * 2 * Math.PI;
      await page.mouse("move", b.x + Math.sin(a) * b.r * 0.8, b.y - Math.cos(a) * b.r * 0.8);
    }
    await page.mouse("move", b.x, b.y);
    await page.mouse("up", b.x, b.y);
    await drawn(page);
    expect(await said(page, "lift")).toBe("R 0.9, G 0.9, B 0.9");
    // Two presses near the top, and what the browser makes of them.
    for (let n = 0; n < 2; n++) {
      await page.mouse("down", b.x, b.y - b.r * 0.8);
      await page.mouse("up", b.x, b.y - b.r * 0.8);
    }
    await page.eval(`${hex("lift")}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    await drawn(page);
    expect(await said(page, "lift")).toBe("R 0.9, G 0.9, B 0.9");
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
    await press(page, "Delete");
    expect(await said(page, "gamma")).toBe("R 1, G 1, B 1");
    // Ten steps to the right: 0.2 of the way, a fifth of the range's own quarter, split by hue.
    await press(page, "ArrowRight", ", shiftKey: true");
    const far = rgb(await said(page, "gamma"))[2] - 1;
    expect(far).toBeGreaterThan(8 * (blue - 1));
    expect(far).toBeLessThan(12 * (blue - 1));
    // The finest step is less than the numbers are rounded to, and still moves one.
    await press(page, "Delete");
    let was = 1;
    for (let n = 0; n < 5; n++) {
      await press(page, "ArrowUp", ", altKey: true");
      const [red, green] = rgb(await said(page, "gamma"));
      expect(red - green).toBeGreaterThan(was - 1);
      was = 1 + red - green;
    }
    expect(was).toBeLessThan(1.02);
    for (let n = 1; n < 6; n++) await page.key("Tab");
    expect(await on()).toBe("highlights");
  }, 60_000);

  test("a saved puck past the side opens with its own numbers, and nothing's unsaved", async () => {
    const page = await open();
    await page.click("Show", "#dock-panel button");
    // The keyboard goes with the button, there and back.
    const held = () => page.eval<string>("document.activeElement.textContent.trim()");
    expect(await held()).toBe("Back to hexagons");
    // The corner of the zone's square, which no hexagon reaches.
    await type(page, "Shadows green to red", "0.1");
    await type(page, "Shadows blue to yellow", "-0.1");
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
    expect(await said(page, "shadows")).toBe("green to red 0.1, blue to yellow -0.1");
    expect(await page.eval<string>(`document.querySelector("#dock").textContent`)).not.toContain(
      "Unsaved",
    );
    // A nudge starts from the numbers, not from the side, where it shows.
    await page.eval(`${hex("shadows")}.focus()`);
    await page.key("ArrowLeft");
    await drawn(page);
    const [a, blue] = rgb(await said(page, "shadows"));
    expect(Math.hypot(a - 0.1, blue + 0.1)).toBeGreaterThan(0.0005);
    expect(Math.hypot(a - 0.1, blue + 0.1)).toBeLessThan(0.004);
  }, 60_000);

  test("at rest it asks for no frames, and a new theme is painted without a touch", async () => {
    const page = await open();
    await drag(page, "lift", 0.3, 0.3);
    await page.mouse("move", 600, 200);
    await rested(page);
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

  test("the agent starting in the middle of a drag ends it there, and the keys do nothing after", async () => {
    const page = await open();
    const b = await box(page, "gain");
    await page.type("#message", "Make it warmer");
    await page.eval(`${hex("gain")}.focus()`);
    await page.mouse("move", b.x, b.y);
    await page.mouse("down", b.x, b.y);
    await page.mouse("move", b.x, b.y - 20);
    await drawn(page);
    const held = await said(page, "gain");
    expect(held).not.toBe("R 1, G 1, B 1");
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Send").click()`,
    );
    await page.until(`${hex("gain")}.getAttribute("aria-disabled") === "true"`);
    await page.mouse("move", b.x, b.y - 40);
    await page.mouse("up", b.x, b.y - 40);
    await press(page, "ArrowRight");
    await press(page, "Delete");
    expect(await said(page, "gain")).toBe(held);
    // Nothing is left held, so it goes to rest.
    await page.mouse("move", 600, 200);
    await rested(page);
  }, 60_000);
});
