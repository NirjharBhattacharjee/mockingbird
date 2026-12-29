import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dockShows, type launch, type Page } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The Colour tab (#539), in the pinned headless Chrome on the in-page fake
 * server (`?fake`): picking the input and a look, dragging a hexagon, the
 * graded still in the player and the scopes drawn from it, hold to compare,
 * reset, Save grade, and the controls shut while the agent works. Each `grade` op the
 * page sends is read from `window.fakeGradeOps`. With MOCKINGBIRD_SHOTS set
 * to a folder, it saves the tab's three views.
 */

type Op = { op: string; id: string; grade: Record<string, unknown> | null };
const ops = (page: Page) => page.eval<Op[]>("window.fakeGradeOps");
const centre = (page: Page, selector: string) =>
  page.eval<{ x: number; y: number }>(`(() => {
    const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  })()`);
/** How many of a scope's pixels aren't black, from its canvas. */
const lit = (page: Page, kind: string) =>
  page.eval<number>(`(() => {
    const c = document.querySelector('canvas[data-scope="${kind}"]');
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) n++;
    return n;
  })()`);
/** Presses Save grade, when there is one: the base before #661 saved on each release. */
const save = (page: Page) =>
  page.eval(
    `[...document.querySelectorAll("#dock button")].find((b) => b.textContent.includes("Save grade"))?.click()`,
  );
const status = (page: Page) =>
  page.eval<string>(`document.querySelector("#dock [role=status]")?.textContent ?? ""`);
/** Says the footage was shot in S-Log3. */
const shotIn = (page: Page) =>
  page.eval(
    `(() => { const s = document.querySelector('#dock-panel select[aria-label="Shot in"]'); s.value = "slog3"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`,
  );
const press = (page: Page, init: string, type = "keydown") =>
  page.eval(`document.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, ...${init} }))`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the colour tab", () => {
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

  /** The fake's thread `id` with the dock open on Colour. */
  const open = async (id: string, dark = true, size = { width: 1600, height: 1000 }) => {
    const page = await chrome.open("about:blank");
    await page.view({ ...size, dark });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#${id}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    // The dock's menu opens it on Colour.
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
    await page.eval("window.fakeGradeOps = []");
    return page;
  };

  test("the input and a look grade a clip, a hexagon's drag sends one op, and the scopes follow the still", async () => {
    const page = await open("t2");
    // The player shows the engine's still, and the scopes are drawn from it.
    await page.until(`document.querySelector('img[data-graded="after"]')`);
    await page.until(`document.querySelector('canvas[data-scope="waveform"]')`);
    await Bun.sleep(300);
    const flat = await lit(page, "waveform");
    expect(flat).toBeGreaterThan(100);
    const scope = (name: string) =>
      page.click(name, "#dock-panel [role=toolbar][aria-label*=scope] button");
    await scope("Vector");
    await page.until(`document.querySelector('canvas[data-scope="vectorscope"]')`);
    await Bun.sleep(300);
    expect(await lit(page, "vectorscope")).toBeGreaterThan(10);
    await scope("Wave");

    // Two clicks: what it was shot in, then a look. Neither is saved yet: a hollow dot says so.
    await shotIn(page);
    await page.click("Warm film", "#dock-panel button");
    await page.until(`document.querySelector('[aria-label="Clip 1, Opening line, unsaved"]')`);
    expect(await status(page)).toBe("Unsaved on clip 1");
    expect(await ops(page)).toEqual([]);
    if (shots) await page.shot(join(shots, "colour-unsaved.png"));
    // Save grade sends both as one op.
    await save(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    expect(await ops(page)).toEqual([
      { op: "grade", id: "c1", grade: { input: "slog3", look: "warm-film" } },
    ]);
    // The server's grade comes back: the clip is marked graded, and the line says it's saved.
    await page.until(`document.querySelector('[aria-label="Clip 1, Opening line, graded"]')`);
    await page.until(
      `document.querySelector("#dock [role=status]")?.textContent === "Saved just now"`,
    );
    if (shots) await page.shot(join(shots, "colour-basic.png"));

    // A hexagon: gain's puck dragged up, to red.
    await page.click("Hex", '#dock-panel [role="tab"]');
    await page.until(`document.querySelector('[data-wheel="gain"]')`);
    const at = await centre(page, '[data-wheel="gain"]');
    await page.mouse("move", at.x, at.y);
    await page.mouse("down", at.x, at.y);
    for (const dy of [10, 20, 30, 40]) await page.mouse("move", at.x, at.y - dy);
    await page.mouse("up", at.x, at.y - 40);
    // Letting go sends nothing; Cmd+S saves it.
    expect((await ops(page)).length).toBe(1);
    await press(page, `{ key: "s", metaKey: true }`);
    await page.until(`window.fakeGradeOps.length === 2`);
    const wheel = (await ops(page))[1] as Op;
    expect(wheel).toMatchObject({ op: "grade", id: "c1" });
    const g = wheel.grade as Record<string, number>;
    expect(g.input).toBe("slog3");
    expect(g.look).toBe("warm-film");
    expect(g.gainR).toBeGreaterThan(1);
    expect(g.gainG).toBeLessThan(1);
    expect(g.gainB).toBeLessThan(1);
    expect(g.gainG).toBeCloseTo(g.gainB as number, 3);
    // What the server saved is what the hexagon and the numbers say.
    await page.until(
      `document.querySelector('[data-wheel="gain"]').getAttribute("aria-valuetext") === "R ${g.gainR}, G ${g.gainG}, B ${g.gainB}"`,
    );
    await page.click("Show", "#dock-panel button");
    await page.until(`document.querySelector('[aria-label="Gain red"]')?.value === "${g.gainR}"`);
    await page.click("Back to hexagons", "#dock-panel button");
    if (shots) await page.shot(join(shots, "colour-hex.png"));

    // Hold \ to see it as shot; let go for the grade again.
    await press(page, `{ key: "\\\\" }`);
    await page.until(`document.querySelector('img[data-graded="before"]')`);
    await press(page, `{ key: "\\\\" }`, "keyup");
    await page.until(`document.querySelector('img[data-graded="after"]')`);

    await page.click("Curves", '#dock-panel [role="tab"]');
    await page.until(`document.querySelector('[aria-label="Luma curve points"]')`);
    if (shots) await page.shot(join(shots, "colour-curves.png"));

    // Reset the whole grade takes it off, once saved.
    await page.until(
      `!document.querySelector("#dock [role=status]")?.textContent.includes("Saving")`,
    );
    // As the keyboard opens it: a scripted click doesn't.
    await page.eval(
      `document.querySelector('#dock [aria-label="More"]').dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))`,
    );
    await page.click("Reset the whole grade", '[role="menuitem"]');
    await save(page);
    await page.until(`window.fakeGradeOps.length === 3`);
    expect((await ops(page))[2]).toEqual({ op: "grade", id: "c1", grade: null });
    await page.until(`document.querySelector('[aria-label="Clip 1, Opening line"]')`);
  }, 60_000);

  test("at 1440 x 900 every page shows whole, with no scrollbar", async () => {
    const page = await open("t2", true, { width: 1440, height: 900 });
    await page.until(`!document.querySelector("#dock [role=status]")`);
    for (const view of ["Basic", "Hex", "Curves", "Finish", "Match"]) {
      await page.click(view, '#dock-panel [role="tab"]');
      await Bun.sleep(300);
      if (shots) await page.shot(join(shots, `colour-1440-${view}.png`));
      const over = await page.eval<{ across: number; down: number }>(
        `(() => { const p = document.querySelector("#dock-panel [role=tabpanel]").parentElement.parentElement; return { across: p.scrollWidth - p.clientWidth, down: p.scrollHeight - p.clientHeight }; })()`,
      );
      expect({ view, ...over }).toEqual({ view, across: 0, down: 0 });
    }
    // The player above keeps a sensible height.
    expect(
      await page.eval<number>(`document.querySelector("#dock").getBoundingClientRect().top`),
    ).toBeGreaterThan(300);
  }, 60_000);

  test("a render swapped in mid-play doesn't leave the player thinking it plays", async () => {
    const page = await open("t2");
    await page.until(`document.querySelector('img[data-graded="after"]')`);
    // The graded picture covers the video's own box, foot and all.
    const box = await page.eval<boolean>(`(() => {
      const a = document.querySelector("video").getBoundingClientRect();
      const b = document.querySelector('img[data-graded="after"]').getBoundingClientRect();
      return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height
        && getComputedStyle(document.querySelector('img[data-graded="after"]').parentElement).clipPath === "none";
    })()`);
    expect(box).toBe(true);
    // An ungraded clip's badge says so.
    expect(
      await page.eval<string>(
        `document.querySelector("[data-graded-at]").parentElement.textContent`,
      ),
    ).toContain("Ungraded");
    // The fake clip has one still for every moment, as a picture clip does: its badge moves with the playhead.
    await page.eval(`document.querySelector("video").currentTime = 1`);
    await page.until(`document.querySelector("[data-graded-at]")?.textContent === " · 0:01.0"`);
    // It plays, so the still steps aside for the video.
    await page.eval(`document.querySelector("video").dispatchEvent(new Event("play"))`);
    await page.until(`!document.querySelector('img[data-graded]')`);
    // Another render is picked while it plays: the old video never says it paused.
    // The menu opens on a real press, not a scripted click.
    const menu = await page.eval<{ x: number; y: number }>(
      `(() => { const r = [...document.querySelectorAll("button")].find((b) => b.title === "Other renders").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("down", menu.x, menu.y);
    await page.mouse("up", menu.x, menu.y);
    await page.until(`document.querySelectorAll('[role="menuitem"]').length === 2`);
    await page.eval(`document.querySelectorAll('[role="menuitem"]')[1].click()`);
    await page.until(`document.querySelector('img[data-graded="after"]')`);
  }, 30_000);

  test("a slider moves with the arrows, and Save grade sends it", async () => {
    const page = await open("t2");
    await page.until(`!document.querySelector("#dock [role=status]")`);
    await page.eval(`document.querySelector('[role="slider"][aria-label="Exposure"]').focus()`);
    const key = (type: string) =>
      page.eval(
        `document.activeElement.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, key: "ArrowRight", shiftKey: true }))`,
      );
    await key("keydown");
    await key("keyup");
    await save(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    expect((await ops(page))[0]).toEqual({ op: "grade", id: "c1", grade: { exposure: 0.5 } });
  }, 30_000);

  test("three quick changes over a slow save all reach the saved grade (#661)", async () => {
    const page = await open("t2");
    await page.until(`!document.querySelector("#dock [role=status]")`);
    // Each save takes 0.7 s, as a slow engine's would.
    await page.eval("window.slowFake = 700");
    // A look, saved; the input picked while that save is out; then, once it has landed and
    // before the input is saved, the exposure.
    await page.click("Warm film", "#dock-panel button");
    await save(page);
    await shotIn(page);
    await page.until(`window.fakeGradeOps.length >= 1`, 5_000);
    await Bun.sleep(300);
    await page.eval(`document.querySelector('[role="slider"][aria-label="Exposure"]').focus()`);
    for (const type of ["keydown", "keyup"]) {
      await page.eval(
        `document.activeElement.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, key: "ArrowRight", shiftKey: true }))`,
      );
    }
    await page.until(
      `!document.querySelector("#dock [role=status]")?.textContent.includes("Saving")`,
    );
    await save(page);
    // Every save has landed once nothing says "Saving…" and no more ops come.
    let n = -1;
    while (n !== (await ops(page)).length) {
      n = (await ops(page)).length;
      await page.until(
        `!document.querySelector("#dock [role=status]")?.textContent.includes("Saving")`,
        10_000,
      );
      await Bun.sleep(1_000);
    }
    const last = (await ops(page)).findLast((o) => o.id === "c1");
    expect(last?.grade).toEqual({ input: "slog3", look: "warm-film", exposure: 0.5 });
  }, 60_000);

  test("while the agent works the controls are shut and say why", async () => {
    const page = await open("t1");
    await page.until(`document.querySelector("#dock [role=status]")`);
    expect(
      await page.eval<string>(`document.querySelector("#dock [role=status]").textContent`),
    ).toContain("The agent is working");
    expect(
      await page.eval<string>(
        `document.querySelector('[role="slider"][aria-label="Exposure"]').getAttribute("aria-disabled")`,
      ),
    ).toBe("true");
    // Words dimmed for it are part of something that says it's shut, not only hard to read.
    const dim: Record<string, string[]> = {};
    for (const name of ["Basic", "Hex", "Curves", "Finish", "Match"]) {
      await dockShows(page, name);
      dim[name] = await page.eval<string[]>(
        `[...document.querySelectorAll("#dock-page *")].filter((el) => getComputedStyle(el).opacity === "0.5" && el.textContent.trim() && !el.closest('[aria-disabled="true"], :disabled') && !el.control?.disabled).map((el) => el.textContent.trim())`,
      );
    }
    expect(dim).toEqual({ Basic: [], Hex: [], Curves: [], Finish: [], Match: [] });
  }, 30_000);
});
