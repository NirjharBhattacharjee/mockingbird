import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page, SETTLED, saveGrade, sideShows } from "./browser.ts";
import { servePage, shot } from "./serve.ts";

/**
 * What the agent did to the grades, on a grading page: a plus on each clip it changed, the line
 * about them once its turn is over, each clip as it was before while a button is held, and the
 * player going to the first of them. The fake's agent saves `window.agentStep` in its turn, which
 * `window.holdFake` keeps going, and `window.agentGrade` as it ends.
 */

const LINE = `document.querySelector("[data-agent-changes]")`;
const TEXT = `${LINE}?.textContent`;
const clip = (n: number) =>
  `document.querySelector('[aria-label="Clips"] [aria-label^="Clip ${n},"]')`;
const button = (name: string) =>
  `[...${LINE}.querySelectorAll("button")].find((b) => (b.ariaLabel ?? b.textContent).startsWith("${name}"))`;
const HOLD = button("Before the agent");
/** The numbers of the clips with a plus. */
const MARKED = `[...document.querySelectorAll('[aria-label="Clips"] button')].flatMap((b, i) => b.querySelector("[data-agent-mark]") && b.ariaLabel.endsWith("changed by the agent") ? [i + 1] : []).join()`;
const AT = `[...document.querySelectorAll('[aria-label="Clips"] button')].findIndex((b) => b.ariaCurrent === "true") + 1`;
/** What the player shows: which picture, and what its badge says before the moment it's of. */
const SHOWN = `(() => {
  const img = document.querySelector("[data-player] img[data-graded]");
  const badge = document.querySelector("[data-graded-at]")?.parentElement;
  return (img?.dataset.graded ?? "") + ": " + (badge?.textContent.split(" ·")[0] ?? "");
})()`;
const GRADED = `${SHOWN} === "after: Graded"`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the agent's changes to the grades", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(() => close?.());

  const load = async (width: number, height: number, dark = true) => {
    const page = await chrome.open("about:blank");
    await page.view({ width, height, dark });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  const open = async (dark = true, width = 1600) => {
    const page = await load(width, 1000, dark);
    await dockShows(page, "Colour");
    await page.until(`${clip(1)} && document.querySelector("video")?.readyState >= 1`);
    await page.until(SETTLED);
    return page;
  };
  /** Starts a turn that goes on until `end`. */
  const begin = async (page: Page) => {
    await page.eval("window.holdFake = true");
    await page.type("#message", "Grade it");
    await page.click("Send");
    await page.until(
      `[...document.querySelectorAll("button")].some((b) => (b.ariaLabel ?? b.innerText).trim() === "Stop")`,
    );
  };
  const end = (page: Page, grades: object) =>
    page.eval(`window.agentGrade = ${JSON.stringify(grades)}; delete window.holdFake`);
  /** Two clips graded by the agent in one turn, 2 and 5, the player on the first of them. */
  const graded = async (page: Page) => {
    await begin(page);
    await end(page, { c2: { exposure: 0.4 }, c5: { look: "warm-film" } });
    await page.until(LINE);
    await page.until(`${AT} === 2`);
  };

  test("the marks show while it works, and the line once it's done", async () => {
    const page = await open();
    await begin(page);
    await page.eval("window.agentStep = { c2: { exposure: 0.4 } }");
    await page.until(`${MARKED} === "2"`);
    expect(await page.eval<string>(`${clip(2)}.ariaLabel`)).toBe(
      "Clip 2, Why Lisbon, graded, changed by the agent",
    );
    expect(await page.eval<boolean>(`!!${LINE}`)).toBe(false);
    // The player stays where it is while the agent works.
    expect(await page.eval<number>(AT)).toBe(1);
    await end(page, { c5: { look: "warm-film" } });
    // The last of them comes with the video fetched as it ends.
    await page.until(`${LINE} && ${MARKED} === "2,5"`);
    expect(await page.eval<string>(TEXT)).toContain("The agent changed 2 clips");
    // A turn that starts lets go of the last one's.
    await begin(page);
    await page.until(`!${LINE} && ${MARKED} === ""`);
    await end(page, { c3: { exposure: 0.2 } });
    await page.until(LINE);
    expect(await page.eval<string>(MARKED)).toBe("3");
    expect(await page.eval<string>(`${LINE}.innerText`)).toContain("The agent changed clip 3");
  }, 60_000);

  test("previous and next go round the clips it changed", async () => {
    const page = await open();
    await graded(page);
    const on = async (name: string, n: number, says: string) => {
      await page.eval(`${button(name)}.click()`);
      await page.until(`${AT} === ${n} && ${TEXT}.includes("${says}")`);
    };
    expect(await page.eval<string>(TEXT)).toContain("1 of 2");
    await on("Next", 5, "2 of 2");
    await on("Next", 2, "1 of 2");
    await on("Previous", 5, "2 of 2");
    // From one it didn't change, to the one nearest that way; there's nothing to hold there.
    await page.eval(`${clip(3)}.click()`);
    await page.until(`${AT} === 3 && ${HOLD}.disabled`);
    await on("Previous", 2, "1 of 2");
    await page.until(`!${HOLD}.disabled`);
  }, 60_000);

  test("held, a clip shows as it was before the agent, by pointer and by keyboard", async () => {
    const page = await open();
    await graded(page);
    await page.until(GRADED);
    const now = await page.eval<string>(`document.querySelector("img[data-graded]").src`);
    const { x, y } = await page.eval<{ x: number; y: number }>(
      `(() => { const r = ${HOLD}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    const back = () =>
      page.until(`${GRADED} && document.querySelector("img[data-graded]").src === "${now}"`);
    await page.mouse("move", x, y);
    await page.mouse("down", x, y);
    await page.until(`${SHOWN} === "agent: Before the agent"`);
    expect(await page.eval<string>(`${HOLD}.getAttribute("aria-pressed")`)).toBe("true");
    await shot(page, "agent-changes-held");
    await page.mouse("up", x, y);
    await back();
    const press = (type: string, key: string, on = HOLD) =>
      page.eval(
        `${on}.dispatchEvent(new KeyboardEvent("${type}", { bubbles: true, key: ${JSON.stringify(key)} }))`,
      );
    for (const key of [" ", "Enter"]) {
      await press("keydown", key);
      await page.until(`${SHOWN} === "agent: Before the agent"`);
      await press("keyup", key);
      await back();
    }
    // The release never comes: the keyboard moves on with the key down, or a touch is taken away.
    await page.eval(`${HOLD}.focus()`);
    await press("keydown", " ");
    await page.until(`${SHOWN} === "agent: Before the agent"`);
    await page.key("Tab");
    await back();
    const pointer = (type: string, button: number) =>
      page.eval(
        `${HOLD}.dispatchEvent(new PointerEvent("${type}", { bubbles: true, button: ${button} }))`,
      );
    await pointer("pointerdown", 0);
    await page.until(`${SHOWN} === "agent: Before the agent"`);
    await pointer("pointercancel", 0);
    await back();
    await pointer("pointerdown", 2);
    expect(await page.eval<string>(`${HOLD}.getAttribute("aria-pressed")`)).toBe("false");
    // Compare is still the frame as shot.
    await press("keydown", "\\", "document.body");
    await page.until(`${SHOWN} === "before: As shot"`);
    await press("keyup", "\\", "document.body");
    await back();
  }, 60_000);

  test("what's held is the grade from before, not the frame as shot, when there was one", async () => {
    const page = await open();
    await begin(page);
    await end(page, { c2: { exposure: -1.5 } });
    await page.until(`${LINE} && ${AT} === 2`);
    await page.until(GRADED);
    const LIGHT = `(async () => {
      const img = document.querySelector("img[data-graded]"); await img.decode();
      const c = Object.assign(document.createElement("canvas"), { width: 8, height: 8 }).getContext("2d");
      c.drawImage(img, 0, 0, 8, 8);
      return c.getImageData(0, 0, 8, 8).data.reduce((a, b) => a + b, 0);
    })()`;
    const dark = await page.eval<number>(LIGHT);
    await begin(page);
    await end(page, { c2: { exposure: 1 } });
    await page.until(`${LINE} && ${HOLD} && !${HOLD}.disabled`);
    await page.until(GRADED);
    await page.eval(
      `${HOLD}.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: " " }))`,
    );
    await page.until(`${SHOWN} === "agent: Before the agent"`);
    expect(Math.abs((await page.eval<number>(LIGHT)) - dark)).toBeLessThan(dark * 0.02);
    // It never hears that it was let go when the window is left.
    await page.eval(`window.dispatchEvent(new Event("blur"))`);
    await page.until(GRADED);
    expect(await page.eval<number>(LIGHT)).toBeGreaterThan(dark * 1.2);
  }, 60_000);

  /** Each thing that keeps the player where it is as a turn ends, and the clip it's then on. */
  const STAYS: [string, number, (page: Page) => Promise<void>, (page: Page) => Promise<void>][] = [
    [
      "the playhead was moved",
      3,
      async () => {},
      async (page) => {
        await page.eval(`${clip(3)}.click()`);
        await page.until(`${AT} === 3`);
      },
    ],
    [
      "a grade is unsaved",
      1,
      async (page) => {
        await page.click("Warm film", "#dock-panel button");
        await page.until(`${clip(1)}.ariaLabel.includes("unsaved")`);
      },
      async () => {},
    ],
    [
      "the video is playing",
      1,
      async () => {},
      async (page) => {
        await page.eval(`document.querySelector("video").dispatchEvent(new Event("play"))`);
      },
    ],
    [
      "the grading page was opened since",
      1,
      (page) => dockShows(page, "Timeline"),
      async (page) => {
        await dockShows(page, "Colour");
        await page.until(clip(1));
      },
    ],
    [
      "it's on a changed clip",
      5,
      async (page) => {
        await page.eval(`${clip(5)}.click()`);
        await page.until(`${AT} === 5`);
      },
      async () => {},
    ],
  ];
  for (const [why, n, before, during] of STAYS) {
    test(`the player stays where it is when ${why}`, async () => {
      const page = await open();
      await before(page);
      await begin(page);
      await during(page);
      await end(page, { c2: { exposure: 0.4 }, c5: { look: "warm-film" } });
      await page.until(LINE);
      await Bun.sleep(400);
      expect(await page.eval<number>(AT)).toBe(n);
    }, 60_000);
  }

  test("a clip saved over by hand loses its mark, and closing lets go of the rest", async () => {
    const page = await open();
    await graded(page);
    await page.click("Faded", "#dock-panel button");
    await page.until(`${clip(2)}.ariaLabel.includes("unsaved")`);
    expect(await page.eval<string>(MARKED)).toBe("2,5");
    await saveGrade(page);
    await page.until(`${MARKED} === "5"`);
    await page.until(`${TEXT}.includes("– of 1") && ${HOLD}.disabled`);
    await page.eval(`${button("Close")}.click()`);
    await page.until(`!${LINE} && ${MARKED} === ""`);
  }, 60_000);

  /** Whether any of the line is cut off, past its edge, or the page under it scrolls sideways. */
  const FITS = `(() => {
    const edge = ${LINE}.getBoundingClientRect();
    const all = [...${LINE}.querySelectorAll("span, button, svg")].filter((el) => el.getBoundingClientRect().width > 2);
    const up = []; for (let el = ${LINE}; el; el = el.parentElement) up.push(el);
    return {
      height: edge.height,
      cut: all.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === "hidden").map((el) => el.textContent),
      outside: all.filter((el) => { const r = el.getBoundingClientRect(); return r.right > edge.right + 0.5 || r.left < edge.left - 0.5; }).map((el) => el.textContent),
      scrolls: up.some((el) => el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)),
    };
  })()`;
  const FIT = { height: 32, cut: [], outside: [], scrolls: false };

  for (const dark of [true, false]) {
    const theme = dark ? "dark" : "light";
    test(`the line fits the dock and a 360 px panel, ${theme}`, async () => {
      const wide = await open(dark);
      await graded(wide);
      await wide.until(GRADED);
      expect(await wide.eval<object>(FITS)).toEqual(FIT);
      await shot(wide, `agent-changes-1600-${theme}`);
      // A dock of 640 px, as in a small window with the panels open.
      await wide.eval(`document.querySelector("#dock-panel").style.width = "640px"`);
      await Bun.sleep(200);
      expect(await wide.eval<object>(FITS)).toEqual(FIT);
      await shot(wide, `agent-changes-640-${theme}`);

      const phone = await load(360, 900, dark);
      // What the grades were is known once the video is in.
      await phone.click("Tabs", "header button");
      await sideShows(phone, "Colour");
      await phone.until(clip(1));
      await phone.click("Conversation", "header button");
      await phone.eval(`window.agentGrade = { c2: { exposure: 0.4 }, c5: { look: "warm-film" } }`);
      await phone.type("#message", "Grade it");
      await phone.click("Send");
      await phone.until("!window.agentGrade");
      await phone.click("Tabs", "header button");
      await sideShows(phone, "Colour");
      await phone.until(LINE);
      expect(await phone.eval<string>(MARKED)).toBe("2,5");
      // Colour was the tab open, behind the conversation, so it's on the first of them.
      await phone.until(`${AT} === 2 && !${HOLD}.disabled`);
      expect(await phone.eval<object>(FITS)).toEqual(FIT);
      await shot(phone, `agent-changes-360-${theme}`);
      const PICTURE = `document.querySelector("[data-colour-picture]").alt`;
      await phone.until(`${PICTURE}.endsWith("graded")`);
      await phone.eval(
        `${HOLD}.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: " " }))`,
      );
      await phone.until(`${PICTURE}.endsWith("before the agent")`);
      await phone.eval(
        `${HOLD}.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: " " }))`,
      );

      // At each width, in a font about as wide as the one Linux gives the page, and for a finger.
      const fits = async (as: string) => {
        for (const width of [360, 430, 543, 544, 700]) {
          await phone.view({ width, height: 900, dark });
          await phone.until(`innerWidth === ${width}`);
          await Bun.sleep(100);
          expect({ as, width, ...(await phone.eval<object>(FITS)) }).toEqual({ as, width, ...FIT });
        }
      };
      await fits("its own font");
      await phone.eval(
        `document.documentElement.style.setProperty("--font-ui", 'Verdana, "DejaVu Sans", sans-serif')`,
      );
      await fits("a wide font");
      // What a touch screen gets: its rules for a finger, which Chrome can't pretend to be.
      await phone.eval(`(() => {
        const on = (rules) => {
          for (const r of rules) {
            if (r.media?.mediaText.includes("pointer: coarse")) r.media.mediaText = "all";
            if (r.cssRules) on(r.cssRules);
          }
        };
        for (const s of document.styleSheets) on(s.cssRules);
      })()`);
      await fits("a wide font, for a finger");
    }, 60_000);
  }
});
