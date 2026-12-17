import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/**
 * The agents view's usage line (#668) in the pinned headless Chrome, on the
 * in-page fake server: the sections switch, the two weeks are a shaded line
 * and not bars, the pointer and the arrow keys read a day off it, and it
 * takes the accent colour of each of the five themes. With MOCKINGBIRD_SHOTS
 * set to a folder it saves stills there.
 */

const shots = process.env.MOCKINGBIRD_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.shot(join(shots, `${name}.png`));
};

const VIEW = `document.querySelector("[data-agents]")`;
const CHART = `${VIEW}.querySelector("[data-chart]")`;
const READOUT = `${VIEW}.querySelector("[data-readout]")`;
const tab = (name: string) => `${VIEW}.querySelector('[role="tab"][data-section="${name}"]')`;
const section = async (page: Page, name: string) => {
  await page.eval(`${tab(name)}.click()`);
  await page.until(`${tab(name)}.ariaSelected === "true"`);
};
const count = (page: Page, selector: string) =>
  page.eval<number>(`${VIEW}.querySelectorAll(${JSON.stringify(selector)}).length`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the agents view's usage line", () => {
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

  const open = async (theme: string, width = 1440, flag?: string) => {
    const page = await chrome.open("about:blank");
    await page.view({ width, height: 900, dark: theme !== "latte" });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.eval(`document.documentElement.dataset.theme = "${theme}"`);
    if (width < 600)
      await page.eval(`document.querySelector('button[aria-label="Show projects"]').click()`);
    if (flag) await page.eval(`window.${flag} = true`);
    const button = `[...document.querySelectorAll("aside button")].find((b) => b.innerText.trim() === "Agents")`;
    await page.eval(`${button}.focus(), ${button}.click()`);
    await page.until(`${VIEW}?.querySelector("[data-agent]")`);
    return page;
  };

  test("the sections switch, and Usage is a line, not bars", async () => {
    const page = await open("mocha");
    const selected = (name: string) => page.eval<string>(`${tab(name)}.ariaSelected`);
    expect(await selected("Your agents")).toBe("true");
    expect(await count(page, "[data-agent]")).toBe(3);
    expect(await count(page, "[data-chart], table")).toBe(0);

    await section(page, "Usage");
    expect(await selected("Your agents")).toBe("false");
    expect(await count(page, "[data-agent]")).toBe(0);
    // Three figures, a line with its area, and no bar anywhere.
    expect(await count(page, "[data-figure]")).toBe(3);
    expect(await count(page, "[data-chart] svg path")).toBe(2);
    expect(await count(page, "[data-day]")).toBe(0);
    expect(
      await page.eval<string>(`${CHART}.querySelector("path[data-line]").getAttribute("d")`),
    ).toStartWith("M");
    // The table of days is folded away until "Show the numbers" is opened.
    expect(await page.eval<boolean>(`${VIEW}.querySelector("details").open`)).toBe(false);
    expect(await page.eval<string>(`${VIEW}.querySelector("summary").innerText`)).toBe(
      "Show the numbers",
    );

    await section(page, "By model");
    expect(await count(page, "[data-chart]")).toBe(0);
    expect(await count(page, "tbody tr")).toBe(3);
    await section(page, "By project");
    expect(await count(page, "tbody tr")).toBe(6);

    // The tabs move with the arrow keys, like the other tab rows.
    await page.eval(`${tab("By project")}.focus()`);
    await page.key("ArrowRight");
    await page.until(`${tab("Your agents")}.ariaSelected === "true"`);
    expect(await page.eval<boolean>(`document.activeElement === ${tab("Your agents")}`)).toBe(true);
    // Home and End go to the first and last, like the side panel's tabs.
    await page.key("End");
    await page.until(`${tab("By project")}.ariaSelected === "true"`);
    expect(await page.eval<boolean>(`document.activeElement === ${tab("By project")}`)).toBe(true);
    await page.key("Home");
    await page.until(`${tab("Your agents")}.ariaSelected === "true"`);
    expect(await page.eval<boolean>(`document.activeElement === ${tab("Your agents")}`)).toBe(true);
  }, 60_000);

  test("the pointer and the arrow keys read a day, and say it", async () => {
    const page = await open("mocha");
    await section(page, "Usage");
    const box = await page.eval<{ x: number; y: number; w: number; h: number }>(
      `(() => { const r = ${CHART}.querySelector("svg").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
    );
    // The pointer: a marker follows it, and the readout says that day.
    expect(await count(page, "[data-marker]")).toBe(0);
    await page.mouse("move", box.x + box.w - 3, box.y + box.h / 2);
    await page.until(`${CHART}.querySelector("[data-marker]")`);
    const last = await page.eval<string>(`${READOUT}.innerText`);
    expect(last).toMatch(/^\w{3} \d+ \w{3}: /);
    await page.mouse("move", box.x + 3, box.y + box.h / 2);
    await page.until(`${READOUT}.innerText !== ${JSON.stringify(last)}`);
    await page.mouse("move", box.x - 40, box.y - 40);
    await page.until(`!${CHART}.querySelector("[data-marker]")`);

    // The keyboard: it takes the focus, starts on the latest day, and Left and Right move the marker.
    await page.eval(`${CHART}.focus()`);
    await page.until(`${CHART}.querySelector("[data-marker]")`);
    expect(await page.eval<string>(`${READOUT}.innerText`)).toBe(last);
    // The slider's own text is what a screen reader gets, so the readout isn't a live region too.
    expect(await page.eval<boolean>(`${READOUT}.hasAttribute("aria-live")`)).toBe(false);
    // A drag on touch scrubs the line instead of scrolling the panel, which still scrolls up and down.
    expect(await page.eval<string>(`getComputedStyle(${CHART}).touchAction`)).toBe("pan-y");
    const at = () =>
      page.eval<string>(`${CHART}.querySelector("[data-marker]")?.dataset.marker ?? ""`);
    const start = await at();
    await page.key("ArrowLeft");
    await page.until(`${CHART}.querySelector("[data-marker]").dataset.marker !== "${start}"`);
    expect((await at()) < start).toBe(true);
    expect(await page.eval<string>(`${READOUT}.innerText`)).not.toBe(last);
    // What the keyboard is on is what a screen reader gets as the slider's text too.
    expect(await page.eval<string>(`${CHART}.getAttribute("aria-valuetext")`)).toBe(
      await page.eval<string>(`${READOUT}.innerText`),
    );
    await page.key("ArrowRight");
    await page.until(`${CHART}.querySelector("[data-marker]").dataset.marker === "${start}"`);
    expect(await page.eval<string>(`${READOUT}.innerText`)).toBe(last);
    // It stops at the end and doesn't wrap.
    await page.key("ArrowRight");
    expect(await at()).toBe(start);
    // Leaving clears the marker.
    await page.eval(`${CHART}.blur()`);
    await page.until(`!${CHART}.querySelector("[data-marker]")`);
  }, 60_000);

  test("a busiest day is shown only when it used tokens", async () => {
    const page = await open("mocha");
    await section(page, "Usage");
    expect(await count(page, '[data-figure="Busiest day"]')).toBe(1);
    // Every day has a cost and no tokens: there is no busiest day to name, not a 0 on the oldest date.
    const cost = await open("mocha", 1440, "costOnlyFake");
    await section(cost, "Usage");
    expect(await count(cost, "[data-figure]")).toBe(2);
    expect(await count(cost, '[data-figure="Busiest day"]')).toBe(0);
  }, 60_000);

  test("the line takes the accent colour of every theme", async () => {
    const colours = new Set<string>();
    for (const theme of ["latte", "frappe", "macchiato", "mocha", "classic"]) {
      const page = await open(theme);
      await section(page, "Usage");
      const read = await page.eval<{
        line: string;
        accent: string;
        stop: string;
        fill: string;
      }>(`(() => {
        const probe = document.createElement("i");
        probe.style.color = "var(--primary)";
        document.body.append(probe);
        const accent = getComputedStyle(probe).color;
        probe.remove();
        const line = getComputedStyle(${CHART}.querySelector("path[data-line]")).stroke;
        const stop = getComputedStyle(${CHART}.querySelector("stop")).stopColor;
        const fill = ${CHART}.querySelector("path[data-area]").getAttribute("fill");
        return { line, accent, stop, fill };
      })()`);
      expect(read.line).toBe(read.accent);
      expect(read.stop).toBe(read.accent);
      expect(read.fill).toStartWith("url(#");
      colours.add(read.accent);
      await page.eval(`${CHART}.focus()`);
      await page.key("ArrowLeft");
      await page.key("ArrowLeft");
      await page.until(`${CHART}.querySelector("[data-marker]")`);
      await shot(page, `chart-${theme}`);
      if (theme === "mocha" || theme === "latte") {
        await page.eval(`${tab("Your agents")}.click()`);
        await shot(page, `section-your-agents-${theme}`);
        for (const name of ["Usage", "By model", "By project"]) {
          await section(page, name);
          await shot(page, `section-${name.toLowerCase().replace(" ", "-")}-${theme}`);
        }
      }
    }
    // Five themes, five accents, all from the theme's token and none written into the chart.
    expect(colours.size).toBe(5);
  }, 120_000);

  test("at phone width the chart fits", async () => {
    const page = await open("mocha", 390);
    await section(page, "Usage");
    const fits = await page.eval<boolean>(
      `${VIEW}.scrollWidth <= ${VIEW}.clientWidth && ${CHART}.getBoundingClientRect().right <= 390`,
    );
    expect(fits).toBe(true);
    await shot(page, "chart-phone");
  }, 60_000);
});
