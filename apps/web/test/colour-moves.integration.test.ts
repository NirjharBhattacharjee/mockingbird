import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page, SETTLED, saveGrade } from "./browser.ts";
import { SIZES } from "./screens.ts";
import { servePage, shot } from "./serve.ts";

/** The colours a grade moves, on the Basic page, on the fake server (`?fake`). */

const SECTION = `document.querySelector('#dock-panel section[aria-label="Shifted colours"]')`;
const HUE = `document.querySelector('[role="slider"][aria-label="Shifted colour\\'s hue"]')`;
const MOVES = `[...${SECTION}.querySelectorAll('[role="toolbar"] button')]`;
const WARP = "#C48A7E>#C58F72  4f7fb0>3f8f9c";
/** What the last save sent as c1's grade. */
const SENT = `window.fakeGradeOps.at(-1).grade`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("shifted colours", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(() => close?.());

  const open = async (width = 1600, height = 1000, dark = true) => {
    const page = await chrome.open("about:blank");
    await page.view({ width, height, dark });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  /** The Basic page with clip 1's grade written by the agent. */
  const graded = async (grade: object) => {
    const page = await open();
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
    expect(await page.eval(`!!${SECTION}`)).toBe(false);
    await page.eval(
      `window.fakeGradeOps = []; window.agentGrade = { c1: ${JSON.stringify(grade)} }`,
    );
    await page.type("#message", "Put the face right");
    await page.click("Send", "button");
    await page.until(SECTION, 10_000);
    await page.until(SETTLED);
    await page.eval(`${SECTION}.scrollIntoView({ block: "nearest" })`);
    return page;
  };
  const box = (page: Page) =>
    page.eval<{ x: number; y: number; w: number }>(
      `(() => { const r = ${HUE}.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; })()`,
    );
  const said = (page: Page) => page.eval<string[]>(`${MOVES}.map((b) => b.ariaLabel)`);
  /** The first move put back to no change, which keeps its chip. */
  const nothing = async (page: Page) => {
    for (const name of ["hue", "saturation", "brightness"])
      await page.eval(
        `${HUE.replace("hue", name)}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`,
      );
    await page.until(`${MOVES}[0].ariaLabel === "brown, not changed"`);
  };
  const hue = (page: Page) => page.eval<number>(`Number(${HUE}.ariaValueNow)`);

  test("each move is listed in words, and one dragged is saved with the rest untouched", async () => {
    const page = await graded({ warp: WARP, fitted: "a mark" });
    const [skin, wall] = await said(page);
    expect(skin).toMatch(/^brown, turned \d+ degrees towards orange/);
    expect(wall).toMatch(/^blue, turned \d+ degrees towards cyan/);
    expect(`${skin}${wall}`).not.toMatch(/#|[0-9a-f]{6}/i);

    await page.eval(`${MOVES}[1].click()`);
    await page.until(`${MOVES}[1].ariaPressed === "true"`);
    const b = await box(page);
    await page.mouse("move", b.x + b.w * 0.3, b.y);
    await page.mouse("down", b.x + b.w * 0.3, b.y);
    for (const part of [0.4, 0.6, 0.7]) await page.mouse("move", b.x + b.w * part, b.y);
    await page.until(`Math.abs(Number(${HUE}.ariaValueNow) - 36) < 2`);
    await page.mouse("up", b.x + b.w * 0.7, b.y);
    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    const sent = await page.eval<{ warp: string; fitted: string }>(SENT);
    expect(sent.fitted).toBe("a mark");
    expect(sent.warp).toMatch(/^#C48A7E>#C58F72 4f7fb0>[0-9a-f]{6}$/);
    expect(sent.warp).not.toBe(WARP);
  }, 30_000);

  test("a slider dragged there and back leaves nothing to save", async () => {
    const page = await graded({ warp: WARP });
    const from = await hue(page);
    await page.eval(`${HUE}.focus()`);
    for (let i = 0; i < 6; i++) await page.key("ArrowRight");
    await page.until(`Number(${HUE}.ariaValueNow) === ${from + 6}`);
    await page.until(`!(${SETTLED})`);
    for (let i = 0; i < 6; i++) await page.key("ArrowLeft");
    await page.until(`Number(${HUE}.ariaValueNow) === ${from}`);
    await page.until(SETTLED);
  }, 30_000);

  test("a shift past the slider's own end can be left and come back to", async () => {
    const page = await graded({ warp: "ff0000>00ffff" });
    const from = await hue(page);
    expect(Math.abs(from)).toBeGreaterThan(90);
    await page.eval(`${HUE}.focus()`);
    const [away, back] = from > 0 ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
    for (let i = 0; i < 3; i++) await page.key(away);
    await page.until(`Math.abs(Number(${HUE}.ariaValueNow)) < ${Math.abs(from)}`);
    await page.until(`!(${SETTLED})`);
    for (let i = 0; i < 3; i++) await page.key(back);
    await page.until(`Number(${HUE}.ariaValueNow) === ${from}`);
    await page.until(SETTLED);
  }, 30_000);

  test("the agent starting in the middle of a drag loses no chip", async () => {
    const page = await graded({ warp: WARP });
    await nothing(page);
    await page.eval(`${MOVES}[1].click()`);
    await page.until(`${MOVES}[1].ariaPressed === "true"`);
    await page.type("#message", "Carry on");
    const b = await box(page);
    await page.mouse("move", b.x + b.w * 0.5, b.y);
    await page.mouse("down", b.x + b.w * 0.5, b.y);
    await page.mouse("move", b.x + b.w * 0.6, b.y);
    await page.until(`!(${SETTLED})`);
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Send").click()`,
    );
    await page.until(`${HUE}.ariaDisabled === "true"`);
    const kept = await said(page);
    for (const part of [0.7, 0.8]) await page.mouse("move", b.x + b.w * part, b.y);
    await page.mouse("up", b.x + b.w * 0.8, b.y);
    await page.until(`${HUE}.ariaDisabled !== "true"`, 10_000);
    expect(await said(page)).toEqual(kept);
  }, 30_000);

  test("another move picked with one still held: the drag ends there", async () => {
    const page = await graded({ warp: WARP });
    const wall = (await said(page))[1];
    const b = await box(page);
    await page.mouse("move", b.x + b.w * 0.5, b.y);
    await page.mouse("down", b.x + b.w * 0.5, b.y);
    await page.mouse("move", b.x + b.w * 0.8, b.y);
    await page.until(`Number(${HUE}.ariaValueNow) > 45`);
    const skin = (await said(page))[0];
    await page.eval(`${MOVES}[1].click()`);
    await page.until(`${MOVES}[1].ariaPressed === "true"`);
    await page.mouse("move", b.x + b.w * 0.1, b.y);
    await page.mouse("up", b.x + b.w * 0.1, b.y);
    expect(await said(page)).toEqual([skin, wall] as string[]);
  }, 30_000);

  test("a move put back to nothing isn't saved but its chip stays, and one can be removed", async () => {
    const page = await graded({ warp: WARP, exposure: 0.5 });
    await nothing(page);
    expect((await said(page)).length).toBe(2);
    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    await page.until(SETTLED);
    expect(await page.eval(SENT)).toEqual({ warp: "4f7fb0>3f8f9c", exposure: 0.5 });
    expect((await said(page))[0]).toBe("brown, not changed");

    // It takes nothing out of the grade; the other one does.
    await page.click("Remove", "#dock-panel section button");
    await page.until(`${MOVES}.length === 1`);
    await page.until(SETTLED);
    await page.click("Remove", "#dock-panel section button");
    await page.until(`!${SECTION}`);
    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 2`);
    expect(await page.eval(SENT)).toEqual({ exposure: 0.5 });
  }, 30_000);

  const resetPage = async (page: Page) => {
    await page.eval(
      `document.querySelector("#dock-actions [aria-label=More]").dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))`,
    );
    await page.click("Reset this page", '[role="menuitem"]');
  };

  test("Basic's tab has a dot for them, and its reset clears them", async () => {
    const page = await graded({ warp: WARP });
    const dot = `document.querySelector('#dock [data-view="basic"] [data-dot]')`;
    expect(await page.eval(`!!${dot}`)).toBe(true);
    await resetPage(page);
    await page.until(`!${SECTION} && !${dot}`);
  }, 30_000);

  test("the reset clears one already put back to no change", async () => {
    const page = await graded({ warp: "c48a7e>c58f72" });
    await nothing(page);
    await resetPage(page);
    await page.until(`!${SECTION}`);
  }, 30_000);

  test("in 360 px it fits, eight moves too", async () => {
    const page = await graded({ warp: Array(8).fill("c48a7e>c58f72").join(" ") });
    expect((await said(page)).length).toBe(8);
    await shot(page, "shifted-colours-eight");
    await page.view({ width: 360, height: 900 });
    await page.until(`!document.querySelector("#dock")`);
    await page.click("Tabs", "header button");
    await page.click("Colour", "#side-tabs [role=tab]");
    const narrow = `document.querySelector('#review-panel section[aria-label="Shifted colours"]')`;
    await page.until(narrow);
    await page.eval(`${narrow}.scrollIntoView({ block: "center" })`);
    await shot(page, "shifted-colours-360");
    expect(
      await page.eval(
        `(() => { const s = ${narrow}; const r = s.getBoundingClientRect(); return [...s.querySelectorAll("button, input, [role=slider]")].filter((e) => { const b = e.getBoundingClientRect(); return b.left < r.left - 8 || b.right > r.right + 8; }).length; })()`,
      ),
    ).toBe(0);
  }, 30_000);

  for (const dark of [true, false])
    test(`the screen in ${dark ? "dark" : "light"}`, async () => {
      const page = await open(1600, 1000, dark);
      await SIZES[0]?.screens.find((s) => s.name === "shifted colours")?.go?.(page);
      await shot(page, `shifted-colours-${dark ? "dark" : "light"}`);
      // A band under the three columns, as wide as them, with its sliders on one line after Remove.
      const at = await page.eval<{
        under: boolean;
        wide: boolean;
        tops: number;
        order: boolean;
      }>(`(() => {
        const box = (e) => e.getBoundingClientRect();
        const band = ${SECTION};
        const columns = [...band.parentElement.children].slice(0, 3).map(box);
        const remove = [...band.querySelectorAll("button")].find((b) => b.innerText.trim() === "Remove");
        const line = [remove, ...[...band.querySelectorAll("[role=slider]")].map((e) => e.parentElement)].map(box);
        return {
          under: columns.every((c) => c.bottom <= box(band).top),
          wide: Math.abs(box(band).left - columns[0].left) < 1 && Math.abs(box(band).right - columns[2].right) < 1,
          tops: new Set(line.map((r) => Math.round(r.top + r.height / 2))).size,
          order: line.length === 4 && line.every((r, i) => !i || r.left >= line[i - 1].right),
        };
      })()`);
      expect(at).toEqual({ under: true, wide: true, tops: 1, order: true });
    }, 30_000);
});
