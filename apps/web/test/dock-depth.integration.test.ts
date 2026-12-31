import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockShows, type launch, type Page, sideShows } from "./browser.ts";
import {
  type Control,
  coloured,
  drawn,
  faint,
  fits,
  focused,
  forced,
  gradients,
  grounds,
  handles,
  laid,
  look,
  open as openEyes,
  painted,
  rings,
  type Seen,
  seams,
  settle,
  THEMES,
  tracks,
  wear,
} from "./dock-eyes.ts";
import { DRAWN, OUTSIDE, PLACED, PLACES } from "./dock-outside.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The dock's look, on the fake (`?fake`) in the pinned Chrome: raised tools and cut-in clips,
 * graphs and scope, that can be read in every theme, that fit with nothing to scroll, and that
 * stay in the dock. Colours are read off pictures of the page (dock-eyes.ts). With
 * MOCKINGBIRD_SHOTS set to a folder, it saves each page in each theme there.
 */

const PAGES = ["Basic", "Hex", "Curves", "Finish", "Match"] as const;
/** The first clip with something set on every page, and two of its colours shifted. */
const GRADE = {
  exposure: 0.4,
  contrast: 1.12,
  highlights: -20,
  temperature: 36,
  look: "warm-film",
  lookMix: 0.7,
  gammaM: 1.08,
  gainR: 1.06,
  gainB: 0.94,
  grain: 0.18,
  vignette: -0.32,
  vignetteSize: 0.62,
};
const WARP = "c48a7e>c58f72 4f7fb0>3f8f9c";

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the dock's look", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  type Size = { width: number; height: number; dark?: boolean; forcedColors?: boolean };
  /** The fake's second thread, in Classic, so the computer's light and dark change no other theme. */
  const open = async (size: Size, layout: object = {}, more = "") => {
    const page = await chrome.open("about:blank");
    await page.view(size);
    await page.first(
      `localStorage.setItem("mockingbird:prefs", ${JSON.stringify(JSON.stringify({ theme: "classic", layout }))})`,
    );
    await page.goto(`http://127.0.0.1:${server.port}/?fake${more}#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    // A narrow window has no dock.
    if (size.width >= 1024)
      await page.until(`document.querySelector('#dock [data-row="Clips"] button')`);
    await openEyes(page);
    return page;
  };
  const show = async (page: Page, name: string) => {
    await dockShows(page, name);
    await page.until(
      `document.querySelector('#dock-page[aria-label="${name}"], #dock-panel [role="tabpanel"][aria-label="${name}"]')?.querySelector("button, input, canvas")`,
    );
    if (name === "Basic")
      await page.until(`document.querySelectorAll('#dock [aria-label="Look"] img').length > 4`);
  };
  /** The first clip's grade, written by the agent. */
  const grade = async (page: Page, g: object, shows = "[data-agent-changes]") => {
    await page.until(
      `!/Saving|agent is working/.test(document.querySelector("#dock-actions").textContent)`,
    );
    await page.eval(`window.agentGrade = ${JSON.stringify({ c1: g })}`);
    await page.type("#message", "Grade it");
    await page.click("Send");
    await page.until("!window.agentGrade");
    await page.until(`document.querySelector("#dock ${shows}")`);
  };
  /** Moves a slider a step, as the keyboard does. */
  const nudge = async (page: Page, name: string) => {
    // Shut while the agent's change is being saved.
    await page.until(
      `!document.querySelector('#dock [role="slider"][aria-label="${name}"]').closest('[aria-disabled="true"]') && !/Saving|agent is working/.test(document.querySelector("#dock-actions").textContent)`,
    );
    await page.eval(
      `document.querySelector('#dock [role="slider"][aria-label="${name}"]').focus()`,
    );
    await page.key("ArrowRight");
  };
  const press = (page: Page, text: string) => page.click(text, "#dock button");

  test("every word, handle, picked ring and icon can be made out in all six themes, on flat grounds", async () => {
    // Taller than it opens, so the shifted colours are in sight too.
    let page = await open({ width: 1440, height: 1000 }, {}, "&tracks=full");
    const found: Record<string, string[]> = {};
    let words = 0;
    let knobs = 0;
    const each = async (name: string, picked: string[] = []) => {
      const blends = await gradients(page);
      if (blends.length) found[`${name}, gradients`] = blends;
      for (const [theme, id, dark] of THEMES) {
        await page.view({ width: 1440, height: 1000, dark });
        await wear(page, id);
        await look(page);
        const got: Seen[] = [await faint(page), await handles(page), await rings(page, picked)];
        words += got[0]?.count ?? 0;
        knobs += got[1]?.count ?? 0;
        const bad = got.flatMap((s) => s.bad);
        if (bad.length) found[`${name}, ${theme}`] = bad;
        await shot(page, `depth-${name}-${theme}`.toLowerCase().replaceAll(" ", "-"));
      }
    };
    const clip = '#dock [aria-current="true"][data-bar]';
    // More tracks than it has the room for, with a clip selected: everything the timeline can show.
    await page.eval(`document.querySelectorAll('#dock [data-row="Clips"] [data-bar]')[1].click()`);
    await page.until(`document.querySelector("#dock [data-line] input")`);
    await each("timeline");
    page = await open({ width: 1440, height: 1000 }, { dockHeight: 600 });
    await each("timeline at rest");
    await show(page, "Basic");
    await grade(page, { ...GRADE, warp: WARP });
    await each("basic", [
      clip,
      '#dock [aria-label="Look"] [aria-pressed="true"] > :first-child',
      '#dock [aria-label="Shifted colours"] [aria-pressed="true"]',
    ]);
    await show(page, "Hex");
    await each("hex", [clip]);
    await press(page, "Show");
    await each("numbers");
    await show(page, "Curves");
    await each("curves");
    await show(page, "Finish");
    await each("finish");
    await show(page, "Match");
    const card = '#dock [aria-label^="Reference "]';
    await page.eval(`document.querySelector('${card}').click()`);
    await page.until(`document.querySelector('${card}[aria-pressed="true"]')`);
    await each("match", [`${card} > :first-child`]);
    // An answer to give: the agent has changed the clip while a grade of it is unsaved.
    await show(page, "Basic");
    await nudge(page, "Exposure");
    await page.until(`document.querySelector("#dock-actions").textContent.includes("Unsaved")`);
    await grade(page, { exposure: -0.4 }, "[data-asks]");
    await each("a question");
    await press(page, "Keep mine");
    await page.eval("window.refuseEdit = true");
    await press(page, "Save");
    await page.until(`document.querySelector('#dock [role="alert"]')`);
    await each("an error");
    console.log(`${words} words and icons, ${knobs} handles`);
    // The walk has to have looked at something to say nothing's wrong.
    expect(words).toBeGreaterThan(3000);
    expect(knobs).toBeGreaterThan(300);
    expect(found).toEqual({});
  }, 60_000);

  test("the tabs, the tools and the cuts are three grounds, 1 px apart, and the open tab joins its page", async () => {
    const page = await open({ width: 1440, height: 1000, dark: true });
    const found: Record<string, string[]> = {};
    for (const [theme, id, dark] of THEMES) {
      await page.view({ width: 1440, height: 1000, dark });
      await wear(page, id);
      await look(page);
      const bad = await tracks(page);
      if (bad.length) found[`Timeline, ${theme}`] = bad;
    }
    for (const name of PAGES) {
      await show(page, name);
      for (const [theme, id, dark] of name === "Basic" ? THEMES : THEMES.slice(0, 1)) {
        await page.view({ width: 1440, height: 1000, dark });
        await wear(page, id);
        await look(page);
        const { bad, count } = await seams(page);
        expect(count).toBeGreaterThan(1);
        bad.push(...(await grounds(page)));
        if (bad.length) found[`${name}, ${theme}`] = bad;
      }
    }
    await show(page, "Hex");
    await press(page, "Show");
    await wear(page, "latte");
    await look(page);
    const { bad } = await seams(page);
    if (bad.length) found.Numbers = bad;
    expect(found).toEqual({});
  }, 60_000);

  // What's read off the dock, and which of the page's own grounds each is, outside it.
  test("the dock's surfaces are colours the rest of the page paints, with no tint, in all six themes", async () => {
    // Taller than it opens, so the shifted colours' button is in sight.
    const page = await open({ width: 1440, height: 1000, dark: true }, { dockHeight: 600 });
    const dock: Record<string, Record<string, string>> = {};
    const each = async (read: (theme: string) => Promise<void>) => {
      for (const [theme, id, dark] of THEMES) {
        await page.view({ width: 1440, height: 1000, dark });
        await wear(page, id);
        await read(theme);
      }
    };
    await each(async (theme) => {
      await look(page);
      dock[theme] = { "a track": await painted(page, '#dock [data-row="Text"]', true) };
    });
    await show(page, "Basic");
    await grade(page, { ...GRADE, warp: WARP });
    await nudge(page, "Exposure");
    await each(async (theme) => {
      await look(page);
      const { tools, tabs, scope } = await coloured(page, {
        tools: '#dock-panel section[aria-label="Light"]',
        tabs: "#dock-panel > header",
        scope: '#dock-panel section[aria-label="Scope"]',
      });
      Object.assign(dock[theme] as object, {
        "the tools": tools,
        "the tabs' ground": tabs,
        "the scope": scope,
        "Save grade": await painted(page, '#dock button[title^="Save grade"]'),
        "a plain button": await painted(page, '#dock button[title^="Remove this shift"]'),
      });
    });
    const outside: Record<string, Record<string, string>> = {};
    await each(async (theme) => {
      outside[theme] = await coloured(page, {
        conversation: "div:has(> form #message)",
        box: "form:has(#message)",
        list: "#sidebar",
        primary: "#sidebar [data-new-thread]",
      });
    });
    // The first thread's agent is at work, so it has a plain button, Stop; and a folded list is a rail.
    await page.eval(`location.hash = "t1"`);
    const stop = 'form:has(#message) button[type="button"].bg-secondary';
    await page.until(`document.querySelector('${stop}')?.textContent.includes("Stop")`);
    await page.click("", 'button[aria-label="Fold the list"]');
    await page.until(`document.querySelector('nav[aria-label="List"]')`);
    await each(async (theme) => {
      Object.assign(
        outside[theme] as object,
        await coloured(page, { rail: 'nav[aria-label="List"]', secondary: stop }),
      );
    });
    const found: string[] = [];
    // The lines and the sliders' grooves are thin, so it's the colours the dock and the page have for them.
    await each(async (theme) => {
      found.push(
        ...(
          await page.eval<string[]>(`(() => {
          const probe = document.body.appendChild(document.createElement("i"));
          const of = (name) => {
            probe.style.color = "var(" + name + ")";
            return eyes.hex(eyes.rgb(getComputedStyle(probe).color));
          };
          const night = getComputedStyle(document.documentElement).colorScheme === "dark";
          const all = { "--seam": of("--border"), "--groove": of(night ? "--input" : "--border") };
          probe.remove();
          return Object.entries(all).flatMap(([name, page]) => {
            const got = eyes.hex(eyes.token(name));
            return got === page ? [] : [name + " is " + got + ", the page's " + page];
          });
        })()`)
        ).map((s) => `${theme}: ${s}`),
      );
    });
    for (const [theme] of THEMES) {
      // Classic's cards are over its page, and by day both are all but white.
      const [tools, tabs, cuts] =
        theme === "Classic by day"
          ? ["box", "list", "secondary"]
          : theme === "Classic at night"
            ? ["box", "conversation", "rail"]
            : ["conversation", "box", "rail"];
      const same = {
        "the tools": tools,
        "the tabs' ground": tabs,
        "the scope": cuts,
        "a track": cuts,
        "Save grade": "primary",
        "a plain button": "secondary",
      };
      for (const [part, from = ""] of Object.entries(same)) {
        const [is, should] = [dock[theme]?.[part], outside[theme]?.[from]];
        if (!is || is !== should) found.push(`${theme}: ${part} is ${is}, the ${from} ${should}`);
      }
    }
    expect(found).toEqual([]);
  }, 60_000);

  // Linux's own font is wider than a Mac's: Verdana stands in for it.
  for (const font of ["its own font", "a wide font"])
    test(`at the height it opens at every page fits in ${font}, with nothing cut off or to scroll`, async () => {
      const page = await open({ width: 1280, height: 900, dark: true });
      if (font === "a wide font")
        await page.eval(
          `document.documentElement.style.setProperty("--font-ui", 'Verdana, "DejaVu Sans", sans-serif')`,
        );
      const found: Record<string, string[]> = {};
      const check = async (at: string, down: boolean) => {
        await settle(page);
        const { bad, count } = await fits(page, down);
        expect(count).toBeGreaterThan(8);
        if (bad.length) found[at] = bad;
        await shot(
          page,
          `${font === "a wide font" ? "wide" : "fits"}-${at}`.toLowerCase().replaceAll(" ", "-"),
        );
      };
      const every = async (at: string, down = true) => {
        for (const name of PAGES) {
          await show(page, name);
          await check(`${at} ${name}`, down);
          if (name !== "Hex") continue;
          await press(page, "Show");
          await check(`${at} numbers`, down);
          await press(page, "Back to hexagons");
        }
      };
      const list = async (is: "Fold" | "Unfold") => {
        await page.click("", `button[aria-label="${is} the list"]`);
        await page.until(`!document.querySelector('button[aria-label="${is} the list"]')`);
      };
      // The dock is 992 to 1680 px wide.
      await every("1280 open");
      await page.view({ width: 1728, height: 900, dark: true });
      await every("1728 open");
      await list("Fold");
      await every("1728 folded");
      await page.view({ width: 1280, height: 900, dark: true });
      await every("1280 folded");
      // In less room the parts are one over the other, and scroll. Nothing's cut off sideways.
      await list("Unfold");
      await page.view({ width: 1024, height: 900, dark: true });
      await every("1024", false);
      // And so may Basic with colours shifted, in any room.
      await show(page, "Basic");
      await grade(page, { warp: WARP });
      for (const width of [1280, 1728]) {
        await page.view({ width, height: 900, dark: true });
        await check(`${width} shifted`, false);
      }
      expect(found).toEqual({});
    }, 60_000);

  test("a slider's handle goes where it's dragged, stepped, typed and put back", async () => {
    const page = await open({ width: 1440, height: 900, dark: true });
    await show(page, "Basic");
    const slider = `document.querySelector('#dock [role="slider"][aria-label="Exposure"]')`;
    const field = `document.querySelector('#dock [aria-label="Exposure, as a number"]')`;
    const value = () => page.eval<number>(`Number(${slider}.ariaValueNow)`);
    /** Where the handle is drawn: the middle of what's light over the groove, in px. */
    const seen = async () => {
      await settle(page);
      await look(page);
      return page.eval<number>(`(() => {
        const r = ${slider}.getBoundingClientRect();
        const y = r.top + r.height / 2 - 7;
        const ground = eyes.at(r.left + 1, r.top + 1);
        const on = Array.from({ length: Math.round(r.width * 2) }, (_, i) => r.left + i / 2)
          .filter((x) => eyes.ratio(eyes.at(x, y), ground) >= 3);
        return on.length ? (on[0] + on.at(-1)) / 2 : -1;
      })()`);
    };
    const there = async () => {
      const x = await page.eval<number>(`eyes.handle(${slider}).x`);
      expect(Math.abs((await seen()) - x)).toBeLessThan(1.5);
    };
    const bar = await page.eval<{ x: number; y: number; w: number }>(
      `(() => { const { x, y, r } = eyes.handle(${slider}); return { x, y, w: r.width }; })()`,
    );
    await there();
    // Held by the handle's top, over the groove.
    await page.mouse("move", bar.x, bar.y - 8);
    await page.mouse("down", bar.x, bar.y - 8);
    await page.mouse("move", bar.x + bar.w * 0.1, bar.y - 8);
    await page.mouse("move", bar.x + bar.w * 0.25, bar.y - 8);
    await page.mouse("up", bar.x + bar.w * 0.25, bar.y - 8);
    const dragged = await value();
    expect(dragged).toBeGreaterThan(0);
    await there();
    await page.eval(`${slider}.focus()`);
    await page.key("ArrowLeft");
    expect(await value()).toBeLessThan(dragged);
    await page.key("ArrowRight");
    expect(await value()).toBeCloseTo(dragged, 2);
    await page.eval(`${field}.focus()`);
    await page.text("-1");
    await page.key("Enter");
    await page.until(`${slider}.ariaValueNow === "-1"`);
    await there();
    await page.eval(`${slider}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    await page.until(`${slider}.ariaValueNow === "0"`);
    await there();
  }, 60_000);

  test("the keyboard's focus shows on every kind of control, by day and at night", async () => {
    const page = await open({ width: 1440, height: 1000, dark: true }, { dockHeight: 600 });
    const on = (label: string) => `#dock [aria-label="${label}"]`;
    const look = `${on("Look")} button[title="Clean"]`;
    const card = on("Reference Golden hour.jpg");
    const kinds: Record<string, Control[]> = {
      Basic: [
        { on: '#dock [role="tab"][aria-selected="true"]', but: "top" },
        { on: '#dock [role="tab"][data-view="curves"]' },
        { on: '#dock button[title^="Save grade"]' },
        { on: "#dock-actions [aria-label=More]" },
        { on: on("Close the dock") },
        { on: on("Play") },
        { on: '#dock [role="slider"][aria-label="Contrast"]' },
        { on: on("Contrast, as a number") },
        { on: on("Shot in") },
        { on: look, round: `${look} > :first-child` },
        { on: `${on("Shifted colours")} button[aria-pressed="false"]` },
        { on: `${on("Which scope")} button[title="Levels"]` },
      ],
      Finish: [{ on: on("Bloom settings") }],
      Match: [{ on: card, round: `${card} > :first-child` }],
      Hex: [{ on: '#dock [role="slider"][aria-label="Lift master"]' }],
    };
    const found: Record<string, string[]> = {};
    const check = async (name: string, controls: Control[]) => {
      for (const id of ["latte", "classic"]) {
        await wear(page, id);
        const bad = await focused(page, controls);
        if (bad.length) found[`${name}, ${id}`] = bad;
      }
    };
    // Off a cut, where Split can be pressed.
    await page.eval(`(() => {
      const r = document.querySelector("#dock [data-ruler]").getBoundingClientRect();
      document.querySelector("#dock [data-ruler]").dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: r.left + r.width * 0.25 }));
    })()`);
    await check("Timeline", [
      { on: '#dock [data-hand="Split here"]:enabled' },
      { on: on("Zoom") },
      { on: '#dock [data-row="Captions"] [data-bar]' },
      { on: '#dock [data-row="Clips"] [data-bar]' },
    ]);
    await show(page, "Basic");
    await grade(page, { warp: WARP });
    await nudge(page, "Exposure");
    for (const [name, controls] of Object.entries(kinds)) {
      await show(page, name);
      await check(name, controls);
    }
    await press(page, "Show");
    await check("Numbers", [
      { on: on("Gain red") },
      // "Back to hexagons", after the tables.
      { on: '#dock div:has(section[aria-label="CDL"]) > button' },
    ]);
    expect(found).toEqual({});
  }, 60_000);

  test("with the system's own few colours the handle, its groove and the open tab still show", async () => {
    const page = await open({ width: 1440, height: 900, forcedColors: true });
    await show(page, "Basic");
    expect(await page.eval<boolean>(`matchMedia("(forced-colors: active)").matches`)).toBe(true);
    await settle(page);
    await look(page);
    await shot(page, "forced-colours");
    expect(await forced(page)).toEqual([]);
  }, 60_000);

  // What the dock's parts share with the rest of the page looks there as it did before them.
  test("nothing outside the dock changed", async () => {
    const found: typeof DRAWN = { latte: {}, classic: {} };
    const see = async (page: Page, all: Record<string, string>) => {
      for (const id of ["latte", "classic"] as const) {
        await wear(page, id);
        Object.assign(found[id], await drawn(page, all));
      }
    };
    const placed: typeof PLACED = {};
    const wide = await open({ width: 1440, height: 900, dark: true });
    await sideShows(wide, "Video");
    await see(wide, OUTSIDE.wide);
    const page = await open({ width: 900, height: 900, dark: true });
    await page.click("Tabs", "fieldset button");
    await sideShows(page, "Video");
    await page.until(`document.querySelector('#review-panel [data-row="Clips"] [data-bar]')`);
    await see(page, OUTSIDE.timeline);
    await sideShows(page, "Colour");
    const tab = (name: string) => page.click(name, "#review-panel [role=tab][data-view]");
    for (const name of PAGES) {
      await tab(name);
      const on = `#review-panel [role="tabpanel"][aria-label="${name}"]`;
      await page.until(`document.querySelector('${on}')?.querySelector("button, input, canvas")`);
      if (name === "Match")
        await page.until(`document.querySelector('${on} [aria-label^="Reference "]')`);
      if (name === "Basic") {
        await page.until(`document.querySelectorAll('${on} [aria-label="Look"] img').length > 4`);
        await page.eval(`document.querySelector('${on} [aria-label="Exposure"]').focus()`);
        await page.key("ArrowRight");
        await page.eval("document.activeElement.blur()");
        await page.click("Clean", `${on} [aria-label="Look"] button`);
      }
      await see(page, OUTSIDE[name]);
      Object.assign(placed, await laid(page, PLACES[name] ?? {}));
    }
    await tab("Hex");
    await page.click("Show", "#review-panel [role=tabpanel] button");
    await see(page, OUTSIDE.numbers);
    Object.assign(placed, await laid(page, PLACES.numbers ?? {}));
    expect(found).toEqual(DRAWN);
    expect(placed).toEqual(PLACED);
  }, 60_000);
});
