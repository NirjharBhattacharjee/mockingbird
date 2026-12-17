import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { dayName } from "../src/lib/usage.ts";
import { buildPage, GIT_WORDS, launch, type Page } from "./browser.ts";

/**
 * The agents view (#394) in the pinned headless Chrome, on the in-page fake
 * server (`?fake`). With MOCKINGBIRD_SHOTS set to a folder, it saves
 * screenshots there: light, dark and phone width, each from the top, at the
 * chart and at the tables, and a workspace where nothing has been used.
 */

const shots = process.env.MOCKINGBIRD_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.shot(join(shots, `${name}.png`));
};

const VIEW = `document.querySelector("[data-agents]")`;
const SCROLL = `${VIEW}.querySelector("section[tabindex]")`;
const text = (page: Page) => page.eval<string>(`${VIEW}?.innerText ?? ""`);
const agent = (page: Page, id: string) =>
  page.eval<string>(`${VIEW}.querySelector('[data-agent="${id}"]').innerText`);
/** A part of the usage by its heading, and the rows of its table as the cells' words. */
const PART = (title: string) => `${VIEW}.querySelector('[data-part="${title}"]')`;
const rows = (page: Page, title: string) =>
  page.eval<string[][]>(
    `[...${PART(title)}.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => c.innerText.replace(/\\s+/g, " ").trim()))`,
  );
const heads = (page: Page, title: string) =>
  page.eval<string[]>(
    `[...${PART(title)}.querySelectorAll("thead th")].map((c) => c.innerText.trim())`,
  );
const pressEscape = (page: Page) =>
  page.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the agents view (integration)", () => {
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
    await chrome?.close();
    server?.stop(true);
  });

  const open = async (o: { width: number; height: number; dark?: boolean }) => {
    const page = await chrome.open("about:blank");
    await page.view(o);
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  /** Opens the view from the list, which is a drawer on a phone. One click from it either way. */
  const BUTTON = `[...document.querySelectorAll("aside button")].find((b) => b.innerText.trim() === "Agents")`;
  const view = async (page: Page, phone = false) => {
    if (phone)
      await page.eval(`document.querySelector('button[aria-label="Show projects"]').click()`);
    // Focused first, as a click or the keyboard leaves it, so closing can put focus back.
    await page.eval(`${BUTTON}.focus(), ${BUTTON}.click()`);
    await page.until(`${VIEW}?.querySelector("[data-agent]")`);
  };

  /** What a person reads there: which agents are installed, the two weeks as bars, and the numbers. */
  const walk = async (o: { width: number; height: number; dark?: boolean }, name: string) => {
    const phone = o.width < 600;
    const page = await open(o);
    await view(page, phone);

    // Every agent the same way: its name, installed or not and why, its version when it has one.
    const claude = await agent(page, "claude");
    for (const words of [
      "Claude",
      "Installed",
      "Version 2.1.337",
      // "at 14:05" the same day and "on Tuesday at 00:05" across midnight, so neither word is checked.
      "You're close to your 5-hour limit. 86% of it is used. It starts again ",
      "Claude said so ",
      "See them any time with /usage in Claude Code.",
    ]) {
      expect(claude).toContain(words);
    }
    const scripted = await agent(page, "scripted");
    expect(scripted).toContain("Installed");
    expect(scripted).not.toContain("Version");
    expect(scripted).toContain(
      "Scripted agent doesn't tell mockingbird about a plan or its limits.",
    );
    const codex = await agent(page, "codex");
    expect(codex).toContain("Not installed");
    expect(codex).toContain("Codex isn't installed on this computer.");
    // Installed or not is said in words, not only by a colour. Nothing says Ready: that would claim a sign-in too (#417).
    expect(await text(page)).not.toContain("Ready");
    expect(await page.eval<number>(`${VIEW}.querySelectorAll("[data-agent]").length`)).toBe(3);

    const seen = await text(page);
    for (const words of [
      "A token is a small piece of text, about three quarters of a word.",
      "These are your own agents' numbers",
      "mockingbird only shows them. It limits nothing by them and sends them nowhere.",
      "Last 14 days",
      "By model",
      "By project and thread",
    ]) {
      expect(seen).toContain(words);
    }

    // Some agent reported a cost, so every table has the column.
    for (const part of ["Last 14 days", "By model", "By project and thread"]) {
      expect((await heads(page, part)).slice(1)).toEqual(["Tokens", "Cost"]);
    }

    // The chart: a place for each of the 14 days, a bar on the 8 that had anything.
    const CHART = `${VIEW}.querySelector("[data-chart]")`;
    const bars = await page.eval<{ day: string; h: number; w: number; slot: number }[]>(
      `[...${CHART}.querySelectorAll("[data-day]")].map((c) => {
        const b = c.firstElementChild?.getBoundingClientRect();
        return { day: c.dataset.day, h: b?.height ?? 0, w: b?.width ?? 0, slot: c.getBoundingClientRect().width };
      })`,
    );
    expect(bars).toHaveLength(14);
    expect(bars.filter((b) => b.h > 0)).toHaveLength(8);
    const heights = bars.map((b) => b.h);
    const tallest = Math.max(...heights);
    // The fullest day fills the chart, and a day with next to nothing still shows.
    expect(tallest).toBeGreaterThan(120);
    expect(Math.min(...heights.filter((h) => h > 0))).toBeGreaterThanOrEqual(2);
    // A bar never fills its place edge to edge or grows past 24 pixels wide.
    for (const b of bars.filter((x) => x.h > 0)) {
      expect(b.w).toBeLessThanOrEqual(24);
      expect(b.w).toBeLessThan(b.slot);
      expect(b.w).toBeGreaterThanOrEqual(8);
    }
    expect(await page.eval<string>(`${CHART}.innerText`)).toContain("in the last 14 days");
    expect(await page.eval<string>(`${CHART}.getAttribute("aria-hidden")`)).toBe("true");
    await shot(page, `agents-${name}`);
    await page.eval(`${PART("Last 14 days")}.scrollIntoView()`);
    await shot(page, `agents-${name}-chart`);

    // The same numbers as a table, which is what a screen reader gets: the latest day first.
    const days = await rows(page, "Last 14 days");
    expect(days).toHaveLength(8);
    const full = bars[heights.indexOf(tallest)]?.day ?? "";
    expect(days).toContainEqual([
      `${dayName(full)} 2.4 million read, 310,000 written, 58 million read again`,
      "60.7 million",
      "$41.20",
    ]);
    expect(days[0]?.[0]).toStartWith(dayName(bars.at(-1)?.day ?? ""));
    // An agent that reported no cost has none shown, and a screen reader hears that.
    expect(days).toContainEqual([
      expect.stringContaining("12 read, 8 written"),
      "20",
      "Not reported",
    ]);
    expect(
      await page.eval<string>(`${PART("Last 14 days")}.querySelector("caption").innerText`),
    ).toBe("Tokens used each day, the latest first");

    const models = await rows(page, "By model");
    expect(models.map((r) => r[0]?.split(") ")[0])).toEqual([
      "claude-sonnet-5 (Claude",
      "claude-haiku-5-5 (Claude",
      "scripted (Scripted agent",
    ]);
    expect(models[0]?.slice(1)).toEqual(["75.8 million", "$52.92"]);
    const projects = await rows(page, "By project and thread");
    expect(projects.map((r) => r[0]?.split(/ [\d,.]+( million)? read,/)[0])).toEqual([
      "Lisbon interview",
      "Colour pass",
      "First rough cut",
      "Short for Instagram",
      "Podcast episode 12",
      "Trim the intro",
    ]);

    // The thread it was opened over is still the open one, with its conversation and its video.
    expect(await page.eval<string>("location.hash")).toBe("#t2");
    expect(await page.eval<boolean>(`!!document.querySelector('[role="log"]')`)).toBe(true);
    expect(
      await page.eval<boolean>(
        `!!document.querySelector('#review-panel section[aria-label="Video"]')`,
      ),
    ).toBe(true);
    // Nothing is wider than the window or than the view.
    const wide = `document.documentElement.scrollWidth > window.innerWidth || ${VIEW}.scrollWidth > ${VIEW}.clientWidth || ${SCROLL}.scrollWidth > ${SCROLL}.clientWidth`;
    expect(await page.eval<boolean>(wide)).toBe(false);
    // The part that scrolls takes the keyboard, since nothing inside it does.
    expect(await page.eval<boolean>(`document.activeElement === ${SCROLL}`)).toBe(true);
    // No version-control word anywhere in it.
    expect(await text(page)).not.toMatch(GIT_WORDS);

    await page.eval(`${PART("By model")}.scrollIntoView()`);
    await shot(page, `agents-${name}-tables`);
    await page.eval(`${PART("Last 14 days")}.scrollIntoView()`);
    return { page, bars };
  };

  test("the agents view from the list: each agent, the chart, the tables, and nothing used yet", async () => {
    const { page, bars } = await walk({ width: 1440, height: 900 }, "light");
    // The line over the chart says what the pointer is on.
    const fullest = bars.reduce((a, b) => (b.h > a.h ? b : a));
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const r = ${VIEW}.querySelector('[data-day="${fullest.day}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("move", at.x, at.y);
    const CHART = `${VIEW}.querySelector("[data-chart]")`;
    await page.until(`${CHART}.innerText.includes("60.7 million tokens, $41.20")`);
    expect(await page.eval<string>(`${CHART}.innerText`)).toContain(dayName(fullest.day));
    await shot(page, "agents-light-pointer");
    // A day with nothing says so.
    const none = bars.find((b) => b.h === 0)?.day ?? "";
    const quiet = await page.eval<{ x: number; y: number }>(
      `(() => { const r = ${VIEW}.querySelector('[data-day="${none}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("move", quiet.x, quiet.y);
    await page.until(`${CHART}.innerText.includes("Nothing used")`);

    // Escape closes it, focus goes back to where it was opened from, and the thread was never left.
    await pressEscape(page);
    await page.until(`!${VIEW}`);
    expect(await page.eval<string>("document.activeElement?.innerText.trim()")).toBe("Agents");
    expect(await page.eval<boolean>(`!!document.querySelector('[role="log"]')`)).toBe(true);

    // A workspace where nothing has been used says so, and still lists the agents.
    await page.eval("window.freshFake = true");
    await view(page);
    await page.until(`${VIEW}.innerText.includes("Nothing has been used yet.")`);
    const empty = await text(page);
    expect(empty).toContain(
      "Once an agent works on one of your videos, what it used shows up here.",
    );
    expect(empty).toContain("These are your own agents' numbers");
    expect(empty).not.toContain("Last 14 days");
    expect(await page.eval<number>(`${VIEW}.querySelectorAll("[data-agent]").length`)).toBe(3);
    expect(await page.eval<number>(`${VIEW}.querySelectorAll("table, [data-chart]").length`)).toBe(
      0,
    );
    await shot(page, "agents-empty");

    // Agents that report no cost leave the column out, not a column of "Not reported" (#417).
    await pressEscape(page);
    await page.until(`!${VIEW}`);
    await page.eval("delete window.freshFake, (window.noCostFake = true)");
    await view(page);
    await page.until(`${PART("Last 14 days")}`);
    for (const part of ["Last 14 days", "By model", "By project and thread"]) {
      expect(await heads(page, part)).toEqual([expect.any(String), "Tokens"]);
    }
    expect(await text(page)).not.toContain("Not reported");
  }, 60_000);

  test("the same in dark", async () => {
    await walk({ width: 1440, height: 900, dark: true }, "dark");
  }, 60_000);

  test("the same at phone width, from the drawer", async () => {
    const { page } = await walk({ width: 390, height: 844 }, "phone");
    // It fills the window, and the drawer it was opened from is out of the way.
    const box = await page.eval<{ w: number; h: number }>(
      `(() => { const r = ${VIEW}.getBoundingClientRect(); return { w: r.width, h: r.height }; })()`,
    );
    expect(box).toEqual({ w: 390, h: 844 });
    expect(
      await page.eval<boolean>(`document.querySelector("aside").className.includes("invisible")`),
    ).toBe(true);
    // Closed, the focus goes to the button that shows the list: the list itself is hidden.
    await pressEscape(page);
    await page.until(`!${VIEW}`);
    expect(await page.eval<string>(`document.activeElement?.getAttribute("aria-label")`)).toBe(
      "Show projects",
    );
  }, 60_000);
});
