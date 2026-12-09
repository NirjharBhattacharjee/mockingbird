import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, GIT_WORDS, launch, type Page } from "./browser.ts";

/**
 * Changing the timeline by hand (#384), in the pinned headless Chrome on the
 * in-page fake server (`?fake`). With MOCKINGBIRD_SHOTS set to a folder, it
 * saves screenshots there: a clip selected (light and dark), a text
 * selected, a preview being made, the timeline while the agent works, and
 * phone width.
 */

const shots = process.env.MOCKINGBIRD_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.shot(join(shots, `${name}.png`));
};

const PANEL = `document.querySelector('section[aria-label="Video"]')`;
const BAR = `${PANEL}.querySelector('[role="progressbar"]')`;
const q = (selector: string) => `${PANEL}.querySelector(${JSON.stringify(selector)})`;
const panelText = (page: Page) => page.eval<string>(`${PANEL}?.innerText ?? ""`);
const versions = (page: Page) => page.eval<number>(`${PANEL}.querySelectorAll("ol > li").length`);
/** The clips' names, in the order they play. */
const clips = (page: Page) =>
  page.eval<string[]>(
    `[...${PANEL}.querySelectorAll('[data-row="Clips"] button')].map((b) => b.title)`,
  );
/** What a screen reader is told about a bar: its name and when it shows. */
const said = (page: Page, row: string, label: string) =>
  page.eval<string>(`${bar(row, label)}?.getAttribute("aria-label") ?? ""`);
const bar = (row: string, label: string) => q(`[data-row="${row}"] button[aria-label^="${label}"]`);
const hand = (name: string) => q(`[data-hand="${name}"]`);
const focused = (page: Page) => page.eval<string>(`document.activeElement?.dataset.hand ?? ""`);

/** Opens the rows and waits for them. */
async function rows(page: Page) {
  await page.until(q('[data-row="Clips"] button'));
  await page.click("All rows", '[aria-label="Video"] button');
  await page.until(q('[data-row="Sound"]'));
}

/** Selects a bar as the keyboard does, and waits for its controls. */
async function pick(page: Page, row: string, label: string) {
  await page.eval(`${bar(row, label)}.click()`);
  await page.until(`${bar(row, label)}.getAttribute("aria-pressed") === "true"`);
}

/** Presses one of the selection's buttons once it can be pressed. */
async function press(page: Page, name: string) {
  await page.until(`${hand(name)} && !${hand(name)}.disabled`);
  await page.eval(`${hand(name)}.focus(); ${hand(name)}.click()`);
}

/** Types over what a field holds and presses Enter. */
async function fill(page: Page, name: string, value: string) {
  await page.until(`${hand(name)} && !${hand(name)}.disabled`);
  await page.eval(`${hand(name)}.select()`);
  await page.type(`section[aria-label="Video"] [data-hand="${name}"]`, value);
  await page.eval(
    `${hand(name)}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
  );
}

/** Waits for one more version than `before`, which is how a change that was made shows. */
const saved = (page: Page, before: number) =>
  page.until(`${PANEL}.querySelectorAll("ol > li").length === ${before + 1}`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("changing the timeline by hand", () => {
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
    try {
      await chrome?.close();
    } finally {
      server?.stop(true);
    }
  });

  const open = async (o: { width: number; height: number; dark?: boolean }, hash: string) => {
    const page = await chrome.open("about:blank");
    await page.view(o);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };

  test("a clip: trimmed by its fields and by dragging, split, moved and deleted", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await rows(page);
    expect(await panelText(page)).toContain("Select something on the timeline to change it.");
    const start = await versions(page);

    await pick(page, "Clips", "Why Lisbon");
    await page.until(q('section[aria-label="Clip: Why Lisbon"]'));
    expect(await page.eval<number>(`${PANEL}.querySelectorAll("[data-handle]").length`)).toBe(2);
    // Selected from the keyboard, the player is at the clip's start, where there's nothing to split.
    expect(await page.eval<boolean>(`${hand("Split here")}.disabled`)).toBe(true);
    expect(await panelText(page)).toContain("move the player to a moment inside it");
    await page.until(`[...${PANEL}.querySelectorAll("img")].every((i) => i.complete)`);
    await shot(page, "hand-clip-light");

    // The clip is 31 s of footage, from 30 to 61. Ending it at 51 leaves 21 s.
    expect(await said(page, "Clips", "Why Lisbon")).toBe("Why Lisbon, 0:12 to 0:43");
    await fill(page, "Ends at", "51");
    await saved(page, start);
    expect(await said(page, "Clips", "Why Lisbon")).toBe("Why Lisbon, 0:12 to 0:33");
    expect(await panelText(page)).toContain("Changed by hand");
    // The keyboard is still where it was.
    await page.until(`!${hand("Ends at")}.disabled`);
    expect(await focused(page)).toBe("Ends at");

    // What the server refuses is said, and nothing changes.
    await fill(page, "Ends at", "9000");
    await page.until(`${q('[role="alert"]')}?.innerText.includes("past the end of the footage")`);
    expect(await versions(page)).toBe(start + 1);
    expect(await page.eval<string>(`${hand("Ends at")}.value`)).toBe("51");
    expect(await said(page, "Clips", "Why Lisbon")).toBe("Why Lisbon, 0:12 to 0:33");

    // Dragging the clip's end 60 px to the left: an outline shows its new length, and letting go trims it.
    const at = await page.eval<{ x: number; y: number; row: number }>(`(() => {
      const h = ${q('[data-handle="end"]')}.getBoundingClientRect();
      const row = ${q('[data-row="Clips"]')}.getBoundingClientRect().width;
      return { x: h.left + h.width / 2, y: h.top + h.height / 2, row };
    })()`);
    await page.mouse("move", at.x, at.y);
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x - 30, at.y);
    await page.mouse("move", at.x - 60, at.y);
    // The video is 86 s long now, so 60 px is this many seconds.
    const by = (60 / at.row) * 86;
    await page.until(`/^\\d+\\.\\d s$/.test(${q("[data-outline]")}?.innerText.trim())`);
    const outline = await page.eval<string>(`${q("[data-outline]")}.innerText`);
    expect(Number.parseFloat(outline)).toBeCloseTo(21 - by, 0);
    expect(await versions(page)).toBe(start + 1);
    await page.mouse("up", at.x - 60, at.y);
    await saved(page, start + 1);
    await page.until(`!${hand("Ends at")}.disabled`);
    const end = Number(await page.eval<string>(`${hand("Ends at")}.value`));
    expect(end).toBeCloseTo(51 - by, 1);

    // A click in the clip moves the player there, and then it can be split there.
    const inside = await page.eval<{ x: number; y: number }>(`(() => {
      const b = ${bar("Clips", "Why Lisbon")}.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    })()`);
    await page.mouse("down", inside.x, inside.y);
    await page.mouse("up", inside.x, inside.y);
    // The fake's render is 2 s long and can't go there. The timeline's marker stays put all the same.
    await Bun.sleep(300);
    expect(await page.eval<boolean>(`${hand("Split here")}.disabled`)).toBe(false);
    await press(page, "Split here");
    await saved(page, start + 2);
    expect(await clips(page)).toEqual([
      "Opening line",
      "Why Lisbon",
      "Why Lisbon",
      "The laugh",
      "Moving here",
      "Last word",
    ]);

    // The first half is still the one selected. It moves behind the laugh, then back.
    await press(page, "Move later");
    await saved(page, start + 3);
    await press(page, "Move later");
    await saved(page, start + 4);
    expect((await clips(page)).slice(1, 4)).toEqual(["Why Lisbon", "The laugh", "Why Lisbon"]);
    await page.until(`!${hand("Move later")}.disabled`);
    expect(await focused(page)).toBe("Move later");
    await press(page, "Move earlier");
    await saved(page, start + 5);
    expect((await clips(page)).slice(1, 4)).toEqual(["Why Lisbon", "Why Lisbon", "The laugh"]);

    await press(page, "Delete");
    await saved(page, start + 6);
    expect(await clips(page)).toHaveLength(5);
    expect(await page.eval<boolean>(`!${q('section[aria-label^="Clip:"]')}`)).toBe(true);
    // With its control gone, the keyboard goes to the rows' button.
    expect(await page.eval<string>(`document.activeElement?.innerText ?? ""`)).toContain(
      "Fewer rows",
    );
    expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);
  }, 60_000);

  test("a field left for the next one saves while focus stays where the person put it (#424)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    // Each change takes 300 ms to save, as it did on the server where this was seen.
    await page.eval("window.slowFake = 300");
    await rows(page);
    const start = await versions(page);
    await pick(page, "Clips", "Why Lisbon");
    const value = (name: string) => page.eval<string>(`${hand(name)}.value`);

    // The clip is 30 to 61 of its footage. A new start, Tab, a new end typed once the start has
    // saved, Enter: the end goes into "Ends at".
    await page.eval(`${hand("Starts at")}.focus(); ${hand("Starts at")}.select()`);
    await page.text("32");
    await page.key("Tab");
    await Bun.sleep(450);
    expect(await focused(page)).toBe("Ends at");
    await page.eval(`${hand("Ends at")}.select()`);
    await page.text("50");
    await page.key("Enter");
    await saved(page, start + 1);
    expect([await value("Starts at"), await value("Ends at")]).toEqual(["32", "50"]);
    expect(await focused(page)).toBe("Ends at");

    // The same with a click on "Ends at": focus is still there once the start has saved.
    await page.eval(`${hand("Starts at")}.focus(); ${hand("Starts at")}.select()`);
    await page.text("33");
    const end = await page.eval<{ x: number; y: number }>(`(() => {
      const b = ${hand("Ends at")}.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    })()`);
    await page.mouse("down", end.x, end.y);
    await page.mouse("up", end.x, end.y);
    await saved(page, start + 2);
    await Bun.sleep(100);
    expect(await focused(page)).toBe("Ends at");
    expect(await value("Starts at")).toBe("33");

    // Two changes 30 ms apart both land: the second waits for the first.
    await page.eval(`${hand("Ends at")}.select()`);
    await page.text("45");
    await page.key("Enter");
    await Bun.sleep(30);
    await page.eval(`${hand("Starts at")}.focus(); ${hand("Starts at")}.select()`);
    await page.text("31");
    await page.key("Enter");
    await saved(page, start + 4);
    expect([await value("Starts at"), await value("Ends at")]).toEqual(["31", "45"]);
    expect(await said(page, "Clips", "Why Lisbon")).toBe("Why Lisbon, 0:12 to 0:26");
  }, 30_000);

  test("a refused change keeps its sentence and drops the one queued behind it (#429)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await page.eval("window.slowFake = 300");
    await rows(page);
    const start = await versions(page);
    await pick(page, "Clips", "Why Lisbon");

    // The clip is 30 to 61 of footage the fake makes 600 s long. An end past it, then a start
    // typed while that saves: the server refuses the end, and the start, asked for on top of it,
    // isn't sent.
    await fill(page, "Ends at", "700");
    await Bun.sleep(30);
    await fill(page, "Starts at", "31");
    await page.until(`document.body.innerText.includes("past the end of the footage")`);
    await Bun.sleep(600);
    expect(await page.eval<string>("document.body.innerText")).toContain(
      "That's past the end of the footage.",
    );
    expect(await versions(page)).toBe(start);
    expect(await page.eval<string>(`${hand("Starts at")}.value`)).toBe("30");

    // A sentence said while a change saves is still there once that change has saved.
    await fill(page, "Ends at", "45");
    await Bun.sleep(30);
    await fill(page, "Starts at", "abc");
    await saved(page, start);
    await Bun.sleep(300);
    expect(
      await page.eval<string>(`${q('section[aria-label^="Clip:"] [role="alert"]')}?.innerText`),
    ).toBe("That isn't a number of seconds. Type one such as 4.5.");
  }, 30_000);

  test("a value typed back while a change saves is the one kept (#429)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await page.eval("window.slowFake = 300");
    await rows(page);
    const start = await versions(page);
    const value = (name: string) => page.eval<string>(`${hand(name)}.value`);
    // A key at a time: typed whole, a value the field already shows wouldn't count as typed.
    const retype = async (name: string, typed: string) => {
      await page.eval(`${hand(name)}.focus(); ${hand(name)}.select()`);
      for (const c of typed) await page.text(c);
      await page.key("Enter");
    };

    // The clip ends at 61. 50, then 61 again before 50 has saved: it ends at 61.
    await pick(page, "Clips", "Why Lisbon");
    await fill(page, "Ends at", "50");
    await Bun.sleep(30);
    await retype("Ends at", "61");
    await saved(page, start + 1);
    await Bun.sleep(400);
    expect(await value("Ends at")).toBe("61");

    // A text's words, changed and changed back the same way.
    await pick(page, "Text", "Ana Duarte, designer");
    await fill(page, "Words", "Ana");
    await Bun.sleep(30);
    await retype("Words", "Ana Duarte, designer");
    await saved(page, start + 3);
    await Bun.sleep(400);
    expect(await value("Words")).toBe("Ana Duarte, designer");
  }, 30_000);

  test("a change still waiting when another conversation is opened is made (#429)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await page.eval("window.slowFake = 300");
    await rows(page);
    const start = await versions(page);
    await pick(page, "Clips", "Why Lisbon");

    // The clip is 30 to 61. An end, then a start queued behind it, then straight to another thread.
    await fill(page, "Ends at", "50");
    await Bun.sleep(30);
    await fill(page, "Starts at", "31");
    const go = (title: string) =>
      page.eval(
        `[...document.querySelectorAll("nav button")].find((b) => b.querySelector("span")?.innerText === ${JSON.stringify(title)}).click()`,
      );
    await go("Short for Instagram");
    await Bun.sleep(1000);
    await go("Colour pass");
    await rows(page);
    expect(await versions(page)).toBe(start + 2);
    expect(await said(page, "Clips", "Why Lisbon")).toBe("Why Lisbon, 0:12 to 0:31");
  }, 30_000);

  const go = (page: Page, title: string) =>
    page.eval(
      `[...document.querySelectorAll("nav button")].find((b) => b.querySelector("span")?.innerText === ${JSON.stringify(title)}).click()`,
    );

  test("a change refused after its editor closed is said when the conversation is opened again (#429)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await page.eval("window.slowFake = 1500");
    await rows(page);
    const start = await versions(page);
    await pick(page, "Clips", "Why Lisbon");
    // The end is past the footage's, and the conversation is left before the server says no.
    await fill(page, "Ends at", "700");
    await go(page, "Short for Instagram");
    await go(page, "Colour pass");
    await page.until(q('[data-row="Clips"] button'));
    await page.until(`document.body.innerText.includes("past the end of the footage")`, 15_000);
    const text = await page.eval<string>("document.body.innerText");
    expect(text).toContain(
      "Something you asked for before you left this conversation wasn't done.",
    );
    expect(await versions(page)).toBe(start);
  }, 30_000);

  test("a change from a reopened conversation waits for the last editor's, which is still saving (#429)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    // The first change takes 1.5 s to save. The second, made once the conversation is open again, is instant.
    await page.eval("window.slowFake = 1500");
    await rows(page);
    const start = await versions(page);
    await pick(page, "Clips", "Why Lisbon");
    await fill(page, "Ends at", "50");
    await go(page, "Short for Instagram");
    await go(page, "Colour pass");
    await page.eval("window.slowFake = 0");
    await rows(page);
    await pick(page, "Clips", "Why Lisbon");
    await fill(page, "Ends at", "45");
    await page.until(`${PANEL}.querySelectorAll("ol > li").length === ${start + 2}`, 15_000);
    await Bun.sleep(300);
    // Sent at once, the first would have landed last, and the clip would end at 50.
    expect(await page.eval<string>(`${hand("Ends at")}.value`)).toBe("45");
  }, 30_000);

  test("a refusal clears when something else is selected or the rows are shut (#416)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await rows(page);
    await pick(page, "Clips", "Why Lisbon");
    const refused = `document.body.innerText.includes("past the end of the footage")`;
    await fill(page, "Ends at", "9000");
    await page.until(refused);
    await pick(page, "Clips", "The laugh");
    expect(await page.eval<boolean>(refused)).toBe(false);

    await fill(page, "Ends at", "9000");
    await page.until(refused);
    await page.eval(`${q("[data-rows]")}.click()`);
    await page.eval(`${q("[data-rows]")}.click()`);
    await page.until(q('[data-row="Sound"]'));
    expect(await page.eval<boolean>(refused)).toBe(false);
  }, 30_000);

  test("a clip selected and then deleted isn't selected again by going back (#416)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await rows(page);
    const start = await versions(page);
    await pick(page, "Clips", "Last word");
    await press(page, "Delete");
    await saved(page, start);
    expect(await clips(page)).not.toContain("Last word");
    await page.click("Go back to this", 'section[aria-label="Video"] button');
    await page.click("Go back", '[role="dialog"] button');
    await saved(page, start + 1);
    await page.until(
      `[...${PANEL}.querySelectorAll('[data-row="Clips"] button')].some((b) => b.title === "Last word")`,
    );
    // The clip is back and nothing is selected, its fields shut.
    expect(
      await page.eval<number>(`${q('[data-row="Clips"] [aria-pressed="true"]')} ? 1 : 0`),
    ).toBe(0);
    expect(await page.eval<boolean>(`!${q('section[aria-label^="Clip:"]')}`)).toBe(true);
  }, 30_000);

  test("a decimal comma, a number that can't be used, and a drag past the other end (#423)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await rows(page);
    const start = await versions(page);
    await pick(page, "Clips", "Why Lisbon");
    const alert = () =>
      page.eval<string>(`${q('section[aria-label^="Clip:"] [role="alert"]')}?.innerText ?? ""`);

    // The clip is 30 to 61 of its footage. `40,5` is 40.5, not 405.
    await fill(page, "Ends at", "40,5");
    await saved(page, start);
    expect(await page.eval<string>(`${hand("Ends at")}.value`)).toBe("40.5");

    // An end of 0 and letters are said, and nothing changes.
    await fill(page, "Ends at", "0");
    await page.until(`${q('section[aria-label^="Clip:"] [role="alert"]')}`);
    expect(await alert()).toBe("That's before it starts. Make the end 30.2 or later.");
    // The field it's about says so, and points at the sentence.
    expect(
      await page.eval<boolean>(`${hand("Ends at")}.getAttribute("aria-invalid") === "true" &&
        document.getElementById(${hand("Ends at")}.getAttribute("aria-describedby"))?.role === "alert"`),
    ).toBe(true);
    await fill(page, "Starts at", "abc");
    expect(await alert()).toBe("That isn't a number of seconds. Type one such as 4.5.");
    expect(await versions(page)).toBe(start + 1);

    // The end dragged far past the start: the clip stops where it can still be seen and grabbed.
    const at = await page.eval<{ x: number; y: number }>(`(() => {
      const h = ${q('[data-handle="end"]')}.getBoundingClientRect();
      return { x: h.left + h.width / 2, y: h.top + h.height / 2 };
    })()`);
    await page.mouse("move", at.x, at.y);
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x - 400, at.y);
    await page.mouse("up", at.x - 400, at.y);
    await saved(page, start + 1);
    const wide = await page.eval<number>(
      `${bar("Clips", "Why Lisbon")}.getBoundingClientRect().width`,
    );
    expect(wide).toBeGreaterThanOrEqual(23);
    expect(await alert()).toBe("");
  }, 30_000);

  test("a text, an overlay and a sound, and then a preview", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await rows(page);
    const start = await versions(page);

    await pick(page, "Text", "Ana Duarte, designer");
    await page.until(q('section[aria-label="Text: Ana Duarte, designer"]'));
    expect(await page.eval<string>(`${hand("Words")}.value`)).toBe("Ana Duarte, designer");
    await page.until(`[...${PANEL}.querySelectorAll("img")].every((i) => i.complete)`);
    await shot(page, "hand-text");
    await fill(page, "Words", "Ana Duarte");
    await saved(page, start);
    expect(await said(page, "Text", "Ana Duarte")).toBe("Ana Duarte, 0:01 to 0:06");
    await fill(page, "Shows to", "4");
    await saved(page, start + 1);
    expect(await said(page, "Text", "Ana Duarte")).toBe("Ana Duarte, 0:01 to 0:04");

    await pick(page, "Overlays", "Map of the city");
    await fill(page, "Shows from", "62.5");
    await saved(page, start + 2);
    expect(await said(page, "Overlays", "Map of the city")).toBe("Map of the city, 1:03 to 1:07");
    await press(page, "Delete");
    await saved(page, start + 3);
    expect(await said(page, "Overlays", "Map of the city")).toBe("");

    await pick(page, "Sound", "Soft piano");
    await fill(page, "Starts at", "5");
    await saved(page, start + 4);
    expect(await said(page, "Sound", "Soft piano")).toBe("Soft piano, 0:05 to 1:36");

    // A change by hand starts a draft of its own. Once that's in, ask for another and hold it.
    await page.until(`!${BAR}`);
    const top = () => page.eval<number>(`${q('[data-row="Clips"]')}.getBoundingClientRect().top`);
    const idle = await top();
    await page.eval("window.holdFake = true");
    await page.click("Render a preview", '[aria-label="Video"] button');
    await page.until(`${BAR}?.getAttribute("aria-valuenow") === "80"`);
    expect(await panelText(page)).toContain("Making a preview, 80%");
    // The progress takes no line of its own, so the timeline doesn't move under the pointer.
    expect(await top()).toBe(idle);
    const button = `[...${PANEL}.querySelectorAll("button")].find((b) => b.innerText.includes("Render a preview"))`;
    expect(await page.eval<boolean>(`${button}.disabled`)).toBe(true);
    await shot(page, "hand-rendering");
    await page.eval("delete window.holdFake");
    await page.until(`!${BAR}`);
    await page.until(`!${button}.disabled`);
    expect(await panelText(page)).toContain("just now");
    expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);
  }, 60_000);

  test("locked while the agent works, and the same in the dark", async () => {
    // t1's agent is in the middle of a turn, with a question waiting.
    const page = await open({ width: 1440, height: 900 }, "#t1");
    await rows(page);
    await pick(page, "Clips", "Why Lisbon");
    await page.until(q('section[aria-label="Clip: Why Lisbon"]'));
    expect(await panelText(page)).toContain("The agent is working on the video.");
    const controls = `[...${q('section[aria-label^="Clip:"]')}.querySelectorAll("button, input")]`;
    expect(await page.eval<number>(`${controls}.length`)).toBe(6);
    expect(await page.eval<boolean>(`${controls}.every((c) => c.disabled)`)).toBe(true);
    expect(
      await page.eval<boolean>(
        `[...${PANEL}.querySelectorAll("button")].find((b) => b.innerText.includes("Render a preview")).disabled`,
      ),
    ).toBe(true);
    await page.until(`[...${PANEL}.querySelectorAll("img")].every((i) => i.complete)`);
    await shot(page, "hand-locked");
    expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);

    const dark = await open({ width: 1440, height: 900, dark: true }, "#t2");
    await rows(dark);
    await pick(dark, "Clips", "Why Lisbon");
    await dark.until(q('section[aria-label="Clip: Why Lisbon"]'));
    await dark.until(`[...${PANEL}.querySelectorAll("img")].every((i) => i.complete)`);
    await shot(dark, "hand-clip-dark");
  }, 30_000);

  test("at phone width: nothing scrolls sideways and every control fits a finger", async () => {
    const page = await open({ width: 390, height: 844 }, "#t2");
    await page.click("Video", "header button");
    await rows(page);
    const start = await versions(page);
    await pick(page, "Clips", "Why Lisbon");
    await page.until(q('section[aria-label="Clip: Why Lisbon"]'));
    const wide = `document.documentElement.scrollWidth > window.innerWidth || ${PANEL}.scrollWidth > ${PANEL}.clientWidth`;
    expect(await page.eval<boolean>(wide)).toBe(false);
    const heights = await page.eval<number[]>(
      `[...${PANEL}.querySelectorAll('section[aria-label^="Clip:"] :is(button, input), [data-row], [data-handle]')].map((c) => c.getBoundingClientRect().height)`,
    );
    expect(heights.length).toBeGreaterThan(10);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(40);
    expect(
      await page.eval<number>(`${q("[data-handle]")}.getBoundingClientRect().width`),
    ).toBeGreaterThanOrEqual(40);
    await page.until(`[...${PANEL}.querySelectorAll("img")].every((i) => i.complete)`);
    await page.eval(`${q('section[aria-label^="Clip:"]')}.scrollIntoView({ block: "end" })`);
    await shot(page, "hand-phone");

    await press(page, "Move later");
    await saved(page, start);
    expect((await clips(page)).slice(1, 3)).toEqual(["The laugh", "Why Lisbon"]);
    expect(await page.eval<boolean>(wide)).toBe(false);
  }, 30_000);

  test("footage goes on an empty timeline from the library, and a clip clicked opens the rows (#407)", async () => {
    const page = await open({ width: 1440, height: 900 }, "");
    await page.until(
      `document.querySelector('nav button[aria-label="New thread in Lisbon interview"]')`,
    );
    await page.eval(
      `document.querySelector('nav button[aria-label="New thread in Lisbon interview"]').click()`,
    );
    await page.until(`${PANEL}?.innerText.includes("Nothing is on the timeline yet.")`);
    await shot(page, "add-empty");
    await page.click("Add from the library", '[aria-label="Video"] button');
    const add = `document.querySelector('[role="dialog"] button[aria-label="Add tram on the hill.mp4 to the timeline"]')`;
    await page.until(add);
    await shot(page, "add-library");
    await page.eval(`${add}.click()`);
    await page.until(`!document.querySelector('[role="dialog"]')`);
    await page.until(q('[data-row="Clips"] button'));
    expect(await clips(page)).toEqual(["tram on the hill.mp4"]);
    expect(await versions(page)).toBe(1);

    // On the short timeline, a click selects the clip and opens the rows with its controls.
    expect(await page.eval<boolean>(`!${q('[data-row="Sound"]')}`)).toBe(true);
    await pick(page, "Clips", "tram on the hill.mp4");
    await page.until(q('section[aria-label="Clip: tram on the hill.mp4"]'));
    expect(await panelText(page)).toContain("Fewer rows");
    await shot(page, "add-picked");
    expect(await page.eval<string>("document.body.innerText")).not.toMatch(GIT_WORDS);
  }, 30_000);
});
