import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dockShows, type launch, type Page, SETTLED, saveGrade, sideShows } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The Colour tab's match, its controls for the newer settings and its wipe (#566), in the
 * pinned headless Chrome on the in-page fake server (`?fake`). Each `grade` op the page sends is
 * read from `window.fakeGradeOps`. With MOCKINGBIRD_SHOTS set to a folder, it saves the tab's views.
 */

type Op = { op: string; id: string; grade: Record<string, unknown> | null };
const ops = (page: Page) => page.eval<Op[]>("window.fakeGradeOps");
const centre = (page: Page, selector: string) =>
  page.eval<{ x: number; y: number; w: number }>(`(() => {
    const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width };
  })()`);
const quiet = (page: Page) => page.until(SETTLED);
/** What the page does for a file dropped on the tab. */
const drop = (page: Page, name: string, type: string) =>
  page.eval(`(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["x"], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }));
    const target = document.querySelector("#dock-panel h3").parentElement;
    for (const kind of ["dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
  })()`);
/** A slider moved a step with the arrow, as a keyboard does. */
const nudge = async (page: Page, label: string, key = "ArrowRight") => {
  await page.eval(`document.querySelector('[role="slider"][aria-label="${label}"]').focus()`);
  for (const type of ["keydown", "keyup"]) {
    await page.eval(
      `document.activeElement.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, key: "${key}", shiftKey: true }))`,
    );
  }
};
/** A number typed into its field and kept. */
const typed = async (page: Page, label: string, text: string) => {
  await page.type(`input[aria-label="${label}"]`, text);
  await page.key("Enter");
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the colour tab's match and controls", () => {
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

  const open = async (id: string) => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1600, height: 1000, dark: true });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#${id}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await dockShows(page, "Colour");
    await page.until(`document.querySelector("#dock-panel [aria-label='Clips']")`);
    await page.eval("window.fakeGradeOps = []");
    await page.until(`document.querySelector('img[data-graded="after"]')`);
    return page;
  };
  const view = async (page: Page, name: string) => {
    await page.click(name, '#dock-panel [role="tab"]');
    await page.until(
      `document.querySelector('#dock-panel [role="tabpanel"][aria-label="${name}"]')`,
    );
  };

  test("a folder dropped on the tab is said to be a folder (#911)", async () => {
    const page = await open("t2");
    // As Chrome gives one; on Windows reading it raises no error.
    await page.eval(`(() => {
      const file = new File([""], "stills");
      const items = [{ kind: "file", getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: true, name: "stills" }) }];
      const drop = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], items, files: [file] } });
      document.querySelector("#dock-panel h3").parentElement.dispatchEvent(drop);
    })()`);
    await page.until(`document.body.innerText.includes("stills is a folder")`);
  }, 30_000);

  test("a picture dropped on the tab is matched, shows at once, and Save grade saves it as one op", async () => {
    const page = await open("t2");
    if (shots) await page.shot(join(shots, "colour-before.png"));
    await drop(page, "Sunset.jpg", "image/jpeg");
    // The drop opens Match, with the file picked.
    await page.until(
      `document.querySelector('[aria-pressed="true"][aria-label="Reference Sunset.jpg"]')`,
    );
    await page.click("Match", "#dock-panel section[aria-label=Match] button");
    await page.until(`document.querySelector('[aria-label="What the match found"]')`);
    const found = await page.eval<string>(
      `document.querySelector('[aria-label="What the match found"]').textContent`,
    );
    expect(found).toContain("74% closer to the reference");
    expect(found).toContain("confidence");
    expect(found).toContain("The colour transfer is mixed in at 100% over the global match.");
    // Shown, not saved: no op yet, and the player's still is the matched grade.
    expect(await ops(page)).toEqual([]);
    await page.until(`document.body.textContent.includes("Unsaved on clip 1")`);
    // Touching another control while it waits saves nothing either.
    await view(page, "Basic");
    await nudge(page, "Highlights");
    expect(await ops(page)).toEqual([]);
    // The player shows it graded; the pane has no picture of its own.
    expect(
      await page.eval<number[]>(
        `['img[data-graded="after"]', "#dock-panel [data-wipe], #dock-panel video"].map((s) => document.querySelectorAll(s).length)`,
      ),
    ).toEqual([1, 0]);
    if (shots) await page.shot(join(shots, "colour-after.png"));

    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    const [op] = await ops(page);
    expect(op).toMatchObject({ op: "grade", id: "c1" });
    expect(op?.grade).toMatchObject({
      temperature: 18,
      contrast: 1.16,
      saturation: 1.12,
      lut: "match-3fa2c81d94b0",
    });
    // The highlight nudge is in the same one version, and the notice is gone.
    expect(typeof op?.grade?.highlights).toBe("number");
    await page.until(`document.body.textContent.includes("Saved just now")`);
    await Bun.sleep(300);
    expect((await ops(page)).length).toBe(1);
  }, 60_000);

  test("a new strength matches again, and Discard puts back what was saved", async () => {
    const page = await open("t2");
    await view(page, "Match");
    await page.click("Golden hour.jpg", "#dock-panel ul[aria-label=References] button");
    await nudge(page, "Strength", "ArrowLeft");
    await page.until(`document.querySelector('[aria-label="What the match found"]')`);
    await page.until(`document.querySelector('[aria-label="Temp, as a number"]') === null`);
    await view(page, "Basic");
    // Ten steps left of 1 is 0.95 of the range: a weaker match, so less warmth than the full 18.
    const temp = Number(
      await page.eval<string>(
        `document.querySelector('input[aria-label="Temp, as a number"]').value`,
      ),
    );
    expect(temp).toBeGreaterThan(0);
    expect(temp).toBeLessThan(18);
    await page.click("Discard", "#dock button");
    await page.until(
      `document.querySelector('input[aria-label="Temp, as a number"]').value === "0"`,
    );
    expect(await ops(page)).toEqual([]);
  }, 60_000);

  test("a file that isn't a picture or a video is refused in words and nothing is picked", async () => {
    const page = await open("t2");
    await drop(page, "notes.txt", "text/plain");
    await page.until(`document.querySelector('#dock-panel [role="alert"]')`);
    expect(
      await page.eval<string>(`document.querySelector('#dock-panel [role="alert"]').textContent`),
    ).toBe("Drop a picture or a video.");
    expect(
      await page.eval<number>(
        `document.querySelectorAll('[aria-pressed="true"][aria-label^="Reference "]').length`,
      ),
    ).toBe(0);
    // Match waits for a reference.
    expect(
      await page.eval<boolean>(
        `[...document.querySelectorAll("#dock-panel section[aria-label=Match] button")].find((b) => b.textContent.includes("Match")).disabled`,
      ),
    ).toBe(true);
  }, 30_000);

  test("Finish shows the settings of the effect picked, by its row or its slider", async () => {
    const page = await open("t2");
    await view(page, "Finish");
    const shown = () =>
      page.eval<{ picked: string[]; name: string; rows: string[]; said: string }>(`(() => {
        const [all, one] = document.querySelectorAll("#dock-panel section");
        return {
          picked: [...all.querySelectorAll('[aria-pressed="true"]')].map((b) => b.ariaLabel),
          name: one.ariaLabel,
          rows: [...one.querySelectorAll('[role="slider"]')].map((b) => b.ariaLabel),
          said: one.querySelector("p")?.textContent ?? "",
        };
      })()`);
    // Nothing is used yet, so it opens on Grain.
    expect(await shown()).toEqual({
      picked: ["Grain settings"],
      name: "Grain",
      rows: ["Grain size", "Grain colour"],
      said: "",
    });
    await nudge(page, "Vignette amount", "ArrowLeft");
    await page.until(`document.querySelector('#dock-panel section[aria-label="Vignette"]')`);
    expect((await shown()).rows.length).toBe(5);
    // Tabbing past the effect after it, to the first of its own settings, leaves it picked.
    for (let i = 0; i < 5; i++) await page.key("Tab");
    expect(await page.eval<string>("document.activeElement.ariaLabel")).toBe(
      (await shown()).rows[0] as string,
    );
    expect((await shown()).picked).toEqual(["Vignette settings"]);
    // No column is taller than its six rows.
    const tall = `Math.max(...[...document.querySelectorAll("#dock-panel section")].map((s) => s.lastElementChild.scrollHeight))`;
    expect(await page.eval<number>(tall)).toBeLessThanOrEqual(192);
    // A press on an effect's name.
    const row = await centre(page, '[aria-label="Sharpen settings"]');
    await page.mouse("down", row.x - row.w / 2 + 30, row.y);
    await page.mouse("up", row.x - row.w / 2 + 30, row.y);
    await page.until(`document.querySelector('#dock-panel section[aria-label="Sharpen"]')`);
    expect(await shown()).toEqual({
      picked: ["Sharpen settings"],
      name: "Sharpen",
      rows: [],
      said: "Nothing else to set.",
    });
    // It opens again on the first effect the grade uses.
    await view(page, "Basic");
    await view(page, "Finish");
    expect((await shown()).picked).toEqual(["Vignette settings"]);
  }, 60_000);

  test("Match is as tall with a match and its long notes as without", async () => {
    const page = await open("t2");
    await view(page, "Match");
    const tall = () =>
      page.eval<number>(
        `document.querySelector('#dock-panel section[aria-label="Make this clip look like"]').lastElementChild.scrollHeight`,
      );
    const empty = await tall();
    expect(empty).toBeLessThanOrEqual(192);
    for (const name of ["a.mov", "b.mov", "c.mov", "d.mov", "e.mov"]) {
      await drop(page, name, "video/quicktime");
      await page.until(
        `document.querySelector('[aria-pressed="true"][aria-label="Reference ${name}"]')`,
      );
    }
    // Six and the Add card, which stays: the pictures scroll sideways, to the one just dropped,
    // and it's still whole when the row's width changes.
    const whole = `(() => {
      const row = document.querySelector('[aria-label="References"]').parentElement;
      const on = row.querySelector('[aria-pressed="true"]').getBoundingClientRect();
      const box = row.getBoundingClientRect();
      const add = document.querySelector('[aria-label="Choose a reference picture or video"]').parentElement;
      return row.scrollLeft > 0 && on.left >= box.left && on.right <= box.right - 1 &&
        add.getBoundingClientRect().right < box.left;
    })()`;
    expect(await page.eval<boolean>(whole)).toBe(true);
    for (const width of [1440, 1700, 1600]) {
      await page.view({ width, height: 1000, dark: true });
      await page.until(`innerWidth === ${width} && ${whole}`);
    }
    await page.click("Match", "#dock-panel section[aria-label=Match] button");
    await page.until(`document.querySelector('[aria-label="What the match found"]')`);
    expect(await tall()).toBe(empty);
    // The line ends above Strength, and its notes open over the pictures.
    expect(
      await page.eval<boolean>(
        `document.querySelector('[aria-label="What the match found"]').getBoundingClientRect().bottom <= document.querySelector('#dock-panel section[aria-label=Match] [role=slider]').getBoundingClientRect().top`,
      ),
    ).toBe(true);
    const notes = await centre(page, "#dock-panel details summary");
    await page.mouse("down", notes.x, notes.y);
    await page.mouse("up", notes.x, notes.y);
    await page.until(`document.querySelector("#dock-panel details[open] p")?.checkVisibility()`);
    expect(await tall()).toBe(empty);
    await page.key("Escape");
    await page.until(`!document.querySelector("#dock-panel details[open]")`);
  }, 60_000);

  test("every new control changes the grade the page sends", async () => {
    const page = await open("t2");
    await quiet(page);
    // Each change is saved on its own, so each is one op to read.
    const sent = async (n: number) => {
      await saveGrade(page);
      await page.until(`window.fakeGradeOps.length === ${n}`);
      return ((await ops(page))[n - 1]?.grade ?? {}) as Record<string, number | string>;
    };

    await view(page, "Basic");
    await nudge(page, "Vibrance");
    expect((await sent(1)).vibrance).toBeGreaterThan(0);
    await quiet(page);
    await nudge(page, "Highlights", "ArrowLeft");
    expect((await sent(2)).highlights).toBeLessThan(0);
    await quiet(page);

    await view(page, "Hex");
    const at = await centre(page, '[data-wheel="shadows"]');
    await page.mouse("move", at.x, at.y);
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x, at.y - at.w / 4);
    await page.mouse("up", at.x, at.y - at.w / 4);
    const zone = await sent(3);
    // Up is red, which is a positive Oklab a and some b.
    expect(zone.shadowA).toBeGreaterThan(0.02);
    expect(zone.shadowB).toBeGreaterThan(0);
    await quiet(page);
    // Every number is in the hexagons' place.
    await page.click("Show", "#dock-panel [role=tabpanel] button");
    await typed(page, "Highlights blue to yellow", "0.05");
    expect((await sent(4)).highB).toBe(0.05);
    await quiet(page);

    await view(page, "Curves");
    await page.click("Hue/hue", "#dock-panel [aria-label='Secondary curve'] button");
    await page.until(`document.querySelector('input[aria-label="Hue/hue curve points"]')`);
    await typed(page, "Hue/hue curve points", "0/0.5 0.4/0.7 1/0.5");
    expect((await sent(5)).hueHue).toBe("0/0.5 0.4/0.7 1/0.5");
    await quiet(page);
    // A click on the curve adds a point to the flat one, and the ends of a hue curve move as one.
    await page.click("Sat/sat", "#dock-panel [aria-label='Secondary curve'] button");
    const cv = await centre(page, '[role="application"][aria-label^="Sat/sat curve"]');
    await page.mouse("down", cv.x, cv.y - 30);
    await page.mouse("up", cv.x, cv.y - 30);
    const sat = await sent(6);
    expect(String(sat.satSat).split(" ").length).toBe(3);
    await quiet(page);
    await page.click("Hue/sat", "#dock-panel [aria-label='Secondary curve'] button");
    await page.eval(
      `document.querySelector('[role="application"][aria-label^="Hue/sat curve"]').focus()`,
    );
    for (const type of ["keydown", "keyup"]) {
      await page.eval(
        `document.activeElement.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, key: "ArrowUp" }))`,
      );
    }
    const wrap = String((await sent(7)).hueSat).split(" ");
    expect(wrap.length).toBe(2);
    // The seam: both ends moved to the same height.
    expect(wrap[0]?.split("/")[1]).toBe(wrap[1]?.split("/")[1] ?? "x");
    await quiet(page);

    // The CDL's numbers are with the hexagons', left showing from before.
    await view(page, "Hex");
    await page.until(`document.querySelector('#dock-panel [aria-label="CDL"]')`);
    await typed(page, "CDL slope red", "1.2");
    expect((await sent(8)).cdlSlopeR).toBe(1.2);
    await quiet(page);

    await view(page, "Finish");
    await nudge(page, "Grain amount");
    expect((await sent(9)).grain).toBeGreaterThan(0);
    await quiet(page);
    await nudge(page, "Vignette amount", "ArrowLeft");
    expect((await sent(10)).vignette).toBeLessThan(0);
    await quiet(page);

    await view(page, "Basic");
    await page.eval(
      `(() => { const s = document.querySelector('select[aria-label="LUT"]'); s.value = "moody-teal"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`,
    );
    expect((await sent(11)).lut).toBe("moody-teal");
    if (shots) {
      await page.until(`document.querySelector('[data-view="finish"]')`);
      await view(page, "Hex");
      await page.shot(join(shots, "colour-hex.png"));
      await view(page, "Curves");
      await page.shot(join(shots, "colour-curves.png"));
    }
  }, 120_000);

  test("the wipe's split moves with the pointer and the keys, between the graded still and the clip as shot", async () => {
    const page = await open("t2");
    // The wipe is on the side panel's Colour tab, below 1024 px.
    await page.view({ width: 1000, height: 1000, dark: true });
    await page.click("Tabs", "header button");
    await sideShows(page, "Colour");
    await page.click("Wipe", "#review-panel button");
    await page.until(`document.querySelector("[data-wipe]")`);
    await page.until(
      `document.querySelector('img[data-wipe-side="before"]') && document.querySelector('img[data-wipe-side="after"]')`,
    );
    const pos = () =>
      page.eval<number>(
        `Number(document.querySelector("[data-wipe-handle]").getAttribute("aria-valuenow"))`,
      );
    expect(await pos()).toBe(50);
    // Both pictures loaded and the page still, or the box moves under the pointer.
    await page.until(`[...document.querySelectorAll("[data-wipe] img")].every((i) => i.complete)`);
    await page.eval(`document.querySelector("[data-wipe]").scrollIntoView({ block: "center" })`);
    await Bun.sleep(300);
    const box = await centre(page, "[data-wipe]");
    // To a quarter of the way across, by dragging.
    const x = box.x - box.w / 4;
    await page.mouse("move", box.x, box.y);
    await page.mouse("down", box.x, box.y);
    await page.mouse("move", x, box.y);
    await page.mouse("up", x, box.y);
    expect(Math.abs((await pos()) - 25)).toBeLessThan(2);
    // The picture clipped to the right of it follows.
    expect(
      await page.eval<string>(
        `document.querySelector('img[data-wipe-side="after"]').style.clipPath`,
      ),
    ).toMatch(/inset\(0(px)? 0(px)? 0(px)? 2\d(\.\d)?%\)/);
    await nudge(page, "Wipe position");
    expect(Math.abs((await pos()) - 35)).toBeLessThan(2);
    // Against the reference, once there is one.
    expect(
      await page.eval<boolean>(
        `[...document.querySelectorAll('[aria-label="Wipe against"] button')][1].disabled`,
      ),
    ).toBe(true);
    if (shots) await page.shot(join(shots, "colour-wipe.png"));
  }, 60_000);
});
