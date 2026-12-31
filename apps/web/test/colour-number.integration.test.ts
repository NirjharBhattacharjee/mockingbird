import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page, SETTLED, saveGrade } from "./browser.ts";
import { servePage } from "./serve.ts";

/**
 * The Colour tab's number fields and its controls shut mid-change (#559), in
 * the pinned headless Chrome on the in-page fake server (`?fake`). The grade
 * ops the page sends are read from `window.fakeGradeOps`.
 */

type Op = { op: string; id: string; grade: Record<string, unknown> | null };
const ops = (page: Page) => page.eval<Op[]>("window.fakeGradeOps");
const SLIDER = `document.querySelector('[role="slider"][aria-label="Exposure"]')`;
const EXPOSURE = `document.querySelector('[aria-label="Exposure, as a number"]')`;
const key = (page: Page, k: string) =>
  page.eval(
    `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "${k}" }))`,
  );
const field = (page: Page) => page.eval<string>(`${EXPOSURE}.value`);
/** Focuses the Exposure number and types `text` over what's in it. */
const typeIn = async (page: Page, text: string) => {
  await page.eval(`${EXPOSURE}.focus()`);
  await page.eval(`${EXPOSURE}.select()`);
  await page.text(text);
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the colour tab's number fields", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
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
    await page.until(SETTLED);
    await page.eval("window.fakeGradeOps = []");
    return page;
  };

  test("the arrows show each step, and Save grade sends the last one", async () => {
    const page = await open("t2");
    await page.eval(`${EXPOSURE}.focus()`);
    const start = Number(await field(page));
    for (let n = 1; n <= 3; n++) {
      await key(page, "ArrowUp");
      // 200 steps across the range of -5 to 5.
      await page.until(`${EXPOSURE}.value === "${Math.round((start + n * 0.05) * 1000) / 1000}"`);
    }
    expect(await ops(page)).toEqual([]);
    await page.eval(`${EXPOSURE}.blur()`);
    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    expect(await ops(page)).toEqual([
      { op: "grade", id: "c1", grade: { exposure: Math.round((start + 0.15) * 1000) / 1000 } },
    ]);
    await Bun.sleep(300);
    expect(await ops(page)).toHaveLength(1);
    // A fine step up and back down again is a number, never the sentence for a bad one.
    await page.eval(`${EXPOSURE}.focus()`);
    const fine = (key: string) =>
      page.eval(
        `${EXPOSURE}.dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", altKey: true, bubbles: true, cancelable: true }))`,
      );
    for (let n = 0; n < 3; n++) await fine("ArrowUp");
    for (let n = 0; n < 3; n++) await fine("ArrowDown");
    expect(Number(await field(page))).toBeCloseTo(start + 0.15, 6);
  }, 30_000);

  test("Escape puts the saved number back and saves nothing", async () => {
    const page = await open("t2");
    await typeIn(page, "1");
    await key(page, "Escape");
    await Bun.sleep(300);
    expect(await field(page)).toBe("0");
    expect(await ops(page)).toEqual([]);
  }, 30_000);

  test("a decimal comma works, and a refusal says why", async () => {
    const page = await open("t2");
    await typeIn(page, "1,5");
    await page.key("Enter");
    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    expect((await ops(page))[0]?.grade).toEqual({ exposure: 1.5 });
    await page.until(SETTLED);
    for (const bad of ["abc", "", "Infinity"]) {
      await typeIn(page, bad);
      await page.key("Enter");
      await page.until(`document.querySelector('#dock-panel [role="alert"]')`);
      expect(
        await page.eval<string>(`document.querySelector('#dock-panel [role="alert"]').innerText`),
      ).toContain("That isn't a number.");
      expect(await field(page)).toBe("1.5");
      // Typing again clears the sentence.
      await page.eval(`${EXPOSURE}.focus()`);
      await page.text("1");
      await page.until(`!document.querySelector('#dock-panel [role="alert"]')`);
      await key(page, "Escape");
    }
    expect(await ops(page)).toHaveLength(1);
  }, 30_000);

  test("a change made as the agent starts working stays unsaved, and nothing is sent", async () => {
    const page = await open("t2");
    const box = await page.eval<{ x: number; y: number; w: number }>(`(() => {
      const b = ${SLIDER}.getBoundingClientRect();
      return { x: b.left, y: b.top + b.height / 2, w: b.width };
    })()`);
    await page.mouse("move", box.x + box.w / 2, box.y);
    await page.mouse("down", box.x + box.w / 2, box.y);
    await page.mouse("move", box.x + box.w * 0.8, box.y);
    await page.until(`${SLIDER}.getAttribute("aria-valuenow") !== "0"`);
    // The agent starts, as a message sent in the middle of the drag does.
    await page.type("#message", "Make it warmer");
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Send").click()`,
    );
    await page.until(`${SLIDER}.getAttribute("aria-disabled") === "true"`);
    await page.mouse("move", box.x + box.w * 0.9, box.y);
    await page.mouse("up", box.x + box.w * 0.9, box.y);
    await Bun.sleep(300);
    // The move up to when the controls shut is held, unsaved, and Save grade waits for the agent.
    expect(await page.eval<string>(`${SLIDER}.getAttribute("aria-valuenow")`)).not.toBe("0");
    expect(
      await page.eval<boolean>(
        `document.querySelector('[aria-label^="Clip 1,"][aria-label$="unsaved"]') !== null`,
      ),
    ).toBe(true);
    await saveGrade(page);
    await Bun.sleep(300);
    expect(await ops(page)).toEqual([]);
  }, 30_000);

  test("a number has no box until it's hovered or focused, and fits the longest value", async () => {
    const page = await open("t2");
    const look = () =>
      page.eval<{ ring: boolean; border: string; colour: string }>(`(() => {
        const s = getComputedStyle(${EXPOSURE});
        return { ring: /[1-9]\\d*px/.test(s.boxShadow), border: s.borderTopWidth, colour: s.color };
      })()`);
    // The box fades in and out, and a busy computer draws the fade's frames late (#1414).
    const ringed = (on: boolean) =>
      page.until(`/[1-9]\\d*px/.test(getComputedStyle(${EXPOSURE}).boxShadow) === ${on}`);
    const rest = await look();
    expect(rest).toMatchObject({ ring: false, border: "0px" });
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const b = ${EXPOSURE}.getBoundingClientRect(); return { x: b.right - 12, y: b.top + 12 }; })()`,
    );
    await page.mouse("move", at.x, at.y);
    // A computer with no mouse, such as CI's Linux, has no hover styles.
    const mouse = await page.eval<boolean>(`matchMedia("(hover: hover)").matches`);
    // With no hover there's no change to wait for, so give a wrong one time to show.
    if (!mouse) await Bun.sleep(300);
    await ringed(mouse);
    await page.mouse("move", at.x, at.y - 300);
    await typeIn(page, "0.3");
    await ringed(true);
    await page.key("Enter");
    // Let go, the box goes, and the changed number is brighter than it was.
    await ringed(false);
    const set = await look();
    expect(set.colour).not.toBe(rest.colour);
    // The longest there are: a spread's five places, and the offset wheel's sign and four.
    for (const longest of ["0.00825", "-0.4995"]) {
      await typeIn(page, longest);
      expect(await page.eval(`${EXPOSURE}.scrollWidth <= ${EXPOSURE}.clientWidth`)).toBe(true);
    }
  }, 30_000);

  test("the arrows go along a row of choices, and a control that shuts takes no more keys", async () => {
    const page = await open("t2");
    const focused = () => page.eval<string>("document.activeElement.textContent");
    await page.click("Curves", '#dock-panel [role="tab"]');
    await page.click("Red", "#dock-panel [aria-label=Curve] button");
    await page.eval(`document.querySelector('[aria-label="Curve"] [tabindex="0"]').focus()`);
    expect(await focused()).toBe("Red");
    await key(page, "ArrowRight");
    expect(await focused()).toBe("Green");
    // It's one stop for Tab.
    await page.key("Tab");
    expect(await page.eval<string>(`document.activeElement.getAttribute("role")`)).toBe(
      "application",
    );

    // What isn't a curve says so, until Escape puts back what was there.
    const text = `input[aria-label="Red curve points"]`;
    await page.type(text, "abc");
    await page.key("Enter");
    await page.until(`document.querySelector('#dock-panel [role="alert"]')`);
    await page.eval(`document.querySelector('${text}').focus()`);
    await key(page, "Escape");
    await page.until(`!document.querySelector('#dock-panel [role="alert"]')`);
    expect(await page.eval<string>(`document.querySelector('${text}').value`)).toBe("");

    await page.click("Basic", '#dock-panel [role="tab"]');
    await page.type("#message", "Make it warmer");
    await page.eval(
      `[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Send").click()`,
    );
    await page.eval(`${SLIDER}.focus()`);
    await page.until(`${SLIDER}.getAttribute("aria-disabled") === "true"`);
    expect(await page.eval<boolean>(`document.activeElement === ${SLIDER}`)).toBe(true);
    await key(page, "ArrowRight");
    await Bun.sleep(200);
    expect(await page.eval<string>(`${SLIDER}.getAttribute("aria-valuenow")`)).toBe("0");
  }, 30_000);

  test("Shot in is picked from a list, and None clears the look", async () => {
    const page = await open("t2");
    const picked = (name: string) =>
      page.until(
        `document.querySelector('#dock-panel [aria-label="Look"] [aria-pressed="true"]')?.textContent === "${name}"`,
      );
    await picked("None");
    await page.eval(`(() => {
      const s = document.querySelector('#dock-panel select[aria-label="Shot in"]');
      s.value = "slog3";
      s.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await page.click("Warm film", "#dock-panel button");
    await picked("Warm film");
    await page.click("None", "#dock-panel button");
    await picked("None");
    await saveGrade(page);
    await page.until(`window.fakeGradeOps.length === 1`);
    expect(await ops(page)).toEqual([{ op: "grade", id: "c1", grade: { input: "slog3" } }]);
  }, 30_000);
});
