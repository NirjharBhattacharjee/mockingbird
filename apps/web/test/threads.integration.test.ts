import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { State } from "@mockingbird/wire";
import { type launch, newThreadIn, type Page, pickIn, showOnly } from "./browser.ts";
import { many, STILL } from "./many-projects.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The thread list with many projects: every thread in one list, each naming
 * its project and its agent. The page's clock is stopped and its socket is the
 * test's, so every run sees the same page.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the thread list (integration)", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  let state: State;
  let prefs: object;
  /** The changes the page asked the server for. */
  let asked: string[];
  /** What it answers a new project or thread with. */
  let made: object;
  let pages: Page[] = [];

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage(async (req) => {
      const { pathname } = new URL(req.url);
      if (!pathname.startsWith("/api/")) return;
      if (pathname === "/api/state") return Response.json(state);
      if (pathname === "/api/prefs") return Response.json(prefs);
      if (req.method === "POST") {
        asked.push(pathname);
        return Response.json(made);
      }
      return Response.json({ error: "Not here." }, { status: 404 });
    }));
  });
  afterAll(async () => {
    await close?.();
  });
  afterEach(async () => {
    for (const page of pages) await page.close();
    pages = [];
  });
  beforeEach(() => {
    state = many();
    prefs = {};
    asked = [];
    made = { thread: "made" };
  });

  const open = async (o: { width?: number; dark?: boolean; at?: string } = {}) => {
    const page = await chrome.open("about:blank");
    pages.push(page);
    page.allowError(/404|Not here/);
    await page.first(STILL);
    await page.view({ width: o.width ?? 1280, height: 900, dark: o.dark });
    await page.goto(`http://127.0.0.1:${server.port}/#${o.at ?? "cap-1"}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  /** Each row under `list`: its title, its time, its project and its agent, as they're seen. */
  const rows = (page: Page, list: string) =>
    page.eval<string[]>(`[...document.querySelectorAll('${list} li.row')].map((li) => [
      li.querySelector("span > span").innerText,
      li.querySelector("time [aria-hidden]").innerText,
      li.querySelector("button > span:last-child").innerText.replace(/\\s+/g, " ").trim(),
      [...li.querySelectorAll("img, [role=img]")].filter((e) => e.checkVisibility()).at(-1).getAttribute(li.querySelector("img") ? "alt" : "aria-label"),
    ].join(" | "))`);
  const REST = 'ul[aria-label="All threads"]';
  const WAITS = 'section[aria-labelledby="needs-you"]';

  test("every project's threads are in one list, the newest first, each with its project and agent", async () => {
    const page = await open({ dark: true });
    expect(await rows(page, WAITS)).toEqual([
      "Titles for the episode | 10d | Podcast episode 12 | Claude",
    ]);
    expect(await rows(page, REST)).toEqual([
      "Colour pass | 1h | Summer in Lisbon | Scripted agent",
      "Trim the intro | 2h | Podcast episode 12 | Codex",
      "New thread 2 | 18h | Youtube · mockingbird | OpenCode",
      "Cut the pauses and add captions | 3d | youtube · repos | Gemini",
      "Make a 30 second vertical short from the talk | 20d | Youtube · mockingbird | Claude",
    ]);
    // Nothing is grouped by project, and an archived one's threads and a side chat aren't here.
    const list = await page.eval<string>(`document.querySelector("#sidebar nav").innerText`);
    expect(list).not.toContain("Gone");
    expect(list).not.toContain("Side");
    expect(
      await page.eval<number>(
        `document.querySelectorAll("#sidebar nav section[aria-label]").length`,
      ),
    ).toBe(0);
    await shot(page, "threads-dark");
  }, 30_000);

  test("a thread that moves goes to the top, and one that asks goes under Needs you", async () => {
    const page = await open();
    const find = (id: string) => {
      const t = state.projects.flatMap((p) => p.threads).find((x) => x.id === id);
      if (!t) throw new Error(id);
      return t;
    };
    const say = () => page.eval(`window.say(${JSON.stringify({ type: "state", state })})`);
    find("low-1").updatedAt += 71.5 * 3_600_000;
    await say();
    await page.until(`document.querySelector('${REST} li').innerText.includes("Cut the pauses")`);
    expect((await rows(page, REST))[0]).toBe(
      "Cut the pauses and add captions | 30m | youtube · repos | Gemini",
    );

    Object.assign(find("cap-2"), { running: true, waiting: true });
    await say();
    await page.until(`document.querySelectorAll('${WAITS} li').length === 2`);
    expect((await rows(page, WAITS))[1]).toStartWith("Make a 30 second vertical short");

    // With nothing waiting the group goes, and no thread goes with it.
    for (const id of ["cap-2", "pod-asks"])
      Object.assign(find(id), { running: false, waiting: false });
    await say();
    await page.until(`!document.querySelector('${WAITS}')`);
    expect((await rows(page, REST)).length).toBe(6);
  }, 30_000);

  test("one project shows alone, what waits elsewhere stays, and opening a hidden thread shows all again", async () => {
    const page = await open();
    const showing = () =>
      page.eval<string>(
        `document.querySelector('#sidebar button[aria-label^="Showing"]').ariaLabel`,
      );
    await showOnly(page, "Youtube · mockingbird");
    expect(await showing()).toBe("Showing Youtube, mockingbird");
    expect((await rows(page, 'ul[aria-label="Threads in Youtube"]')).length).toBe(2);
    expect((await rows(page, WAITS)).length).toBe(1);
    await page.until(`document.querySelector('#sidebar button[aria-label="Files of Youtube"]')`);

    // By its address, as Back does.
    await page.eval(`location.hash = "trip-1"`);
    await page.until(`document.querySelector('${REST}')`);
    expect(await showing()).toBe("Showing all projects");

    // From a thread's own menu, and let go by one press.
    await pickIn(page, '#sidebar button[aria-label="More for Colour pass"]', "Show only");
    expect((await rows(page, 'ul[aria-label="Threads in Summer in Lisbon"]')).length).toBe(1);
    await page.click("", '#sidebar button[aria-label="Show all projects"]');
    await page.until(`document.querySelector('${REST}')`);

    // A project with nothing in it can still be got to.
    await showOnly(page, "Wedding");
    await page.until(
      `document.querySelector("#sidebar nav").innerText.includes("No threads yet.")`,
    );
  }, 30_000);

  test("New thread asks which project, the open one first, and starts it there at once when one shows", async () => {
    const page = await open();
    await page.eval(
      `document.querySelector("[data-new-thread]").dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))`,
    );
    await page.until(`document.querySelector('[role="menu"]')`);
    expect(
      await page.eval<string[]>(
        `[...document.querySelectorAll('[role="menuitem"]')].map((m) => m.innerText.replace(/\\s+/g, " "))`,
      ),
    ).toEqual([
      "Youtube · mockingbird",
      "Summer in Lisbon",
      "Podcast episode 12",
      "youtube · repos",
      "Wedding",
    ]);
    expect(asked).toEqual([]);
    await page.key("Escape");
    await page.until(`!document.querySelector('[role="menu"]')`);

    await newThreadIn(page, "Wedding");
    await page.until(`location.hash === "#made"`);
    expect(asked).toEqual(["/api/projects/p-empty/threads"]);

    await page.eval(`location.hash = "cap-1"`);
    await showOnly(page, "Podcast episode 12");
    await page.click("", '#sidebar button[aria-label="New thread in Podcast episode 12"]');
    await page.until(`location.hash === "#made"`);
    expect(asked[1]).toBe("/api/projects/p-pod/threads");
  }, 30_000);

  test("each agent's own logo is drawn, in the version for the theme", async () => {
    // A theme of its own colours keeps its logos whatever the computer is set to; the rest follow it.
    for (const [theme, dark, drawn] of [
      ["latte", false, "light"],
      ["latte", true, "light"],
      ["frappe", true, "dark"],
      ["macchiato", true, "dark"],
      ["mocha", true, "dark"],
      ["mocha", false, "dark"],
      ["classic", false, "light"],
      ["classic", true, "dark"],
      ["system", false, "light"],
      ["system", true, "dark"],
    ] as const) {
      prefs = { theme };
      const page = await open({ dark });
      await page.until(
        `document.documentElement.dataset.theme === "${theme === "system" ? (dark ? "mocha" : "latte") : theme}"`,
      );
      const logos = `[...document.querySelectorAll("#sidebar li img[data-logo]")].filter((i) => i.checkVisibility())`;
      await page.until(`${logos}.every((i) => i.complete)`);
      const seen = await page.eval<Record<string, string>>(
        `Object.fromEntries(${logos}.map((i) => [i.dataset.logo, i.naturalWidth > 0 ? i.src.split("/").pop().replace(/-[^-]*$/, "") : "broken"]))`,
      );
      const two = (id: string) => (drawn === "dark" ? `${id}-dark` : id);
      expect({ theme, dark, seen }).toEqual({
        theme,
        dark,
        seen: {
          claude: "claude",
          gemini: "gemini",
          opencode: two("opencode"),
          codex: two("codex"),
        },
      });
      // One each: the other version isn't there as well.
      expect(await page.eval<number>(`${logos}.length`)).toBe(5);
    }
  }, 60_000);

  test("nothing is cut off or pushed out at the narrowest list, and a phone's buttons fit a finger", async () => {
    prefs = { "layout.side": 220, layout: { side: 220 } };
    const page = await open();
    await page.eval(`document.querySelector("#sidebar").style.setProperty("--side", "220px")`);
    expect(
      await page.eval<boolean>(
        `(() => { const n = document.querySelector("#sidebar nav"); return n.scrollWidth > n.clientWidth; })()`,
      ),
    ).toBe(false);
    // What tells two projects of one name apart is what has to be read.
    expect(
      await page.eval<[string, boolean][]>(`[...document.querySelectorAll("#sidebar li.row")]
        .flatMap((li) => [...li.querySelectorAll("span")].filter((s) => /^ · /.test(s.textContent) && !s.children.length))
        .map((s) => [s.textContent, s.scrollWidth > s.clientWidth])`),
    ).toEqual([
      [" · mockingbird", false],
      [" · repos", false],
      [" · mockingbird", false],
    ]);
    await shot(page, "threads-220");
    // With one project showing, its row of buttons is at its fullest.
    await showOnly(page, "Youtube · mockingbird");
    expect(
      await page.eval<string[]>(`(() => {
        const edge = document.querySelector("#sidebar").getBoundingClientRect().right;
        return [...document.querySelectorAll("#sidebar button")]
          .filter((b) => b.checkVisibility() && b.getBoundingClientRect().right > edge)
          .map((b) => b.ariaLabel ?? b.innerText);
      })()`),
    ).toEqual([]);
    await shot(page, "threads-220-one");

    const phone = await open({ width: 390 });
    await phone.eval(`document.querySelector('[aria-label="Show projects"]').click()`);
    await phone.until(`document.querySelector("#sidebar").getBoundingClientRect().left === 0`);
    expect(
      await phone.eval<string[]>(`[...document.querySelectorAll("#sidebar button")]
        .filter((b) => b.checkVisibility() && b.getBoundingClientRect().height < 32)
        .map((b) => b.ariaLabel ?? b.innerText)`),
    ).toEqual([]);
    expect(
      await phone.eval<number[]>(
        `(() => { const r = document.querySelector('[aria-label="More for Trim the intro"]').getBoundingClientRect(); return [r.width, r.height]; })()`,
      ),
    ).toEqual([44, 44]);
    await shot(phone, "threads-phone");
  }, 30_000);

  test("what's brought back or opened is in the list, though another project was showing alone", async () => {
    const page = await open();
    const say = () => page.eval(`window.say(${JSON.stringify({ type: "state", state })})`);
    const alone = async (name: string) => {
      await showOnly(page, name);
      await page.until(`!document.querySelector('${REST}')`);
    };
    // The project brought back.
    await alone("Podcast episode 12");
    await page.eval(
      `document.querySelector('#sidebar button[aria-label^="Showing"]').dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))`,
    );
    for (const item of ["Archived projects (1)", "Bring back Old reel"])
      await page.click(item, '[role="menuitem"]');
    await page.until(`document.querySelector('${REST}')`);

    // A settled thread of another project; one of its own leaves it showing alone.
    await page.click("", '#sidebar button[aria-label="Settled threads: 1"]');
    await alone("Podcast episode 12");
    await page.click("Bring back", "#sidebar section button");
    await page.until(`document.querySelector('${REST}')`);
    await showOnly(page, "Youtube · mockingbird");
    await page.click("Bring back", "#sidebar section button");
    while (asked.length < 3) await Bun.sleep(5);
    // Answered after it, so the page has had its answer to that one.
    await page.eval(`fetch("/api/state").then((r) => r.text())`);
    expect((await rows(page, 'ul[aria-label="Threads in Youtube"]')).length).toBe(2);
    expect(asked).toEqual([
      "/api/projects/p-old",
      "/api/threads/cap-done",
      "/api/threads/cap-done",
    ]);

    // A folder that's open already, and holds no thread to go to.
    made = { project: "p-empty", already: true };
    await page.click("Open a folder", "#sidebar button");
    await page.until(`document.querySelector('[role="dialog"] input')`);
    await page.type('[role="dialog"] input', "/Users/me/Movies/Wedding");
    await page.click("Open", '[role="dialog"] button');
    await page.until(`document.querySelector('${REST}')`);

    // The last one left isn't still picked when the others are back, its own thread open throughout.
    await page.eval(`location.hash = "pod-1"`);
    await page.until(`document.querySelector('li[data-project="p-pod"][data-picked="true"]')`);
    await alone("Podcast episode 12");
    const all = state.projects;
    state.projects = all.filter((p) => p.id === "p-pod");
    await say();
    await page.until(`!document.querySelector('#sidebar button[aria-label="Show all projects"]')`);
    state.projects = all;
    await say();
    await page.until(`document.querySelector('${REST}')`);
  }, 30_000);

  test("the open thread leads: the others step back, but not one in use or one that waits", async () => {
    prefs = { theme: "classic" };
    const page = await open({ dark: true });
    // How a row's title, time and logo are drawn, once nothing is part way through a fade.
    const drawn = async (row: string) => {
      await page.until(
        `document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)`,
      );
      return page.eval<string[]>(`(() => {
        const row = ${row};
        const [title, time, logo] = ["span > span", "time", "img[data-logo]"].map((s) => getComputedStyle(row.querySelector(s)));
        return [title.color, time.color, logo.opacity];
      })()`);
    };
    const other = `document.querySelector('${REST} > li:not([data-picked="true"]):has(img[data-logo="claude"])')`;
    const full = ["oklch(0.95 0.004 260)", "oklch(0.7 0.012 260)", "1"];
    const back = ["oklch(0.66 0.012 260)", "oklch(0.585 0.012 260)", "0.5"];
    expect(await drawn(`document.querySelector('#sidebar li[data-picked="true"]')`)).toEqual(full);
    expect(await drawn(other)).toEqual(back);
    expect(await drawn(`document.querySelector('${WAITS} li:has(time)')`)).toEqual(full);
    // The keyboard's focus brings one back, and leaving it lets it go again.
    await page.eval(`${other}.querySelector("button").focus({ focusVisible: true })`);
    expect(await drawn(other)).toEqual(full);
    await page.eval("document.activeElement.blur()");
    expect(await drawn(other)).toEqual(back);
    // With none open there is nothing to lead.
    await page.eval(
      `document.querySelector('#sidebar li[data-picked="true"]').dataset.picked = "false"`,
    );
    expect(await drawn(other)).toEqual(full);
  }, 30_000);

  test("a thread's time is read out when the row is in use, and stays in sight on a phone", async () => {
    const time = (page: Page) =>
      page.eval<string[]>(`(() => {
        const row = document.querySelector('#sidebar li.row[data-picked="true"]');
        row.querySelector("button").focus();
        const s = getComputedStyle(row.querySelector("time"));
        return [row.querySelector("time .sr-only").textContent, s.visibility, s.opacity];
      })()`);
    expect(await time(await open())).toEqual(["18 hours ago", "visible", "0"]);
    const phone = await open({ width: 390 });
    await phone.eval(`document.querySelector('[aria-label="Show projects"]').click()`);
    await phone.until(`document.querySelector("#sidebar").getBoundingClientRect().left === 0`);
    expect(await time(phone)).toEqual(["18 hours ago", "visible", "1"]);
  }, 30_000);

  test("with no project the list offers the two ways to start one, and an archived one can come back", async () => {
    state.projects = state.projects.filter((p) => p.archived);
    const page = await open({ at: "" });
    const said = await page.eval<string>(`document.querySelector("#sidebar").innerText`);
    expect(said).toContain("New project");
    expect(said).toContain("Open a folder");
    expect(said).not.toContain("New thread");
    await shot(page, "threads-none");
    await page.eval(
      `document.querySelector('#sidebar button[aria-label="Showing no projects"]').dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))`,
    );
    for (const item of ["Archived projects (1)", "Bring back Old reel"])
      await page.click(item, '[role="menuitem"]');
    await page.until(`!document.querySelector('[role="menu"]')`);
    expect(asked).toEqual(["/api/projects/p-old"]);
  }, 30_000);

  test("folders that went missing share one box, and a side chat that asks is under Needs you", async () => {
    for (const p of state.projects) if (p.id === "p-low" || p.id === "p-trip") p.missing = true;
    for (const p of state.projects)
      for (const t of p.threads) if (t.side) Object.assign(t, { running: true, waiting: true });
    const page = await open();
    expect(
      await page.eval<number>(`document.querySelectorAll("#sidebar nav [role=alert]").length`),
    ).toBe(1);
    expect(
      await page.eval<string[]>(
        `[...document.querySelectorAll("#sidebar nav [role=alert] button")].map((b) => b.ariaLabel)`,
      ),
    ).toEqual(["Find its folder: Summer in Lisbon", "Find its folder: youtube, repos"]);
    const chat = `document.querySelector('${WAITS} [data-side-chat="p-trip"]')`;
    expect(await page.eval<string>(`${chat}.innerText`)).toContain("Summer in Lisbon");
    // It opens beside that project's last thread, and isn't listed once that's open.
    await page.eval(`${chat}.querySelector("button").click()`);
    await page.until(`location.hash === "#trip-1" && !${chat}`);
  }, 30_000);
});
