import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { allText, buildPage, GIT_WORDS, launch, type Page, versionsIn } from "./browser.ts";

/**
 * The video panel in the pinned headless Chrome, on the in-page fake server
 * (`?fake`). With MOCKINGBIRD_SHOTS set to a folder, it saves screenshots
 * there: light, dark, the timeline opened up, the comparison, the empty
 * player and phone width. The tests of changing the timeline by hand are in
 * hand.integration.test.ts.
 */

const shots = process.env.MOCKINGBIRD_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.shot(join(shots, `${name}.png`));
};

const PANEL = `document.querySelector('#review-panel')`;
const panelText = (page: Page) => page.eval<string>(`${allText(PANEL)}`);
const count = (page: Page, selector: string) =>
  page.eval<number>(`${PANEL}.querySelectorAll(${JSON.stringify(selector)}).length`);
const visible = (page: Page, expression: string) =>
  page.eval<boolean>(`!!(${expression}) && (${expression}).getBoundingClientRect().width > 0`);
const versions = (page: Page) => page.eval<number>(versionsIn(PANEL));

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the video panel (integration)", () => {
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

  const open = async (o: { width: number; height: number; dark?: boolean }, hash: string) => {
    const page = await chrome.open("about:blank");
    await page.view(o);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${hash}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };

  test("going back to a thread opened a moment ago shows it at once, with no skeleton (#570)", async () => {
    // t1 has a conversation and a video; t2 a video and no messages yet.
    const page = await open({ width: 1440, height: 900 }, "#t1");
    await page.until(`${PANEL}?.querySelector("video")`);
    const loading = `[...document.querySelectorAll('[role="status"]')].some((e) => e.textContent === "Loading the video")`;
    // Nor the conversation's empty start, for a thread that has messages: t2's is marked.
    const starts = `[...document.querySelectorAll("main *")].filter((e) => !e.childElementCount && e.textContent === "What should we do with your video?")`;
    const empty = `${starts}.some((e) => !e.dataset.old)`;
    await page.eval(`location.hash = "#t2"`);
    await page.until(`!(${loading}) && ${empty} && ${PANEL}?.querySelector("video")`);
    await page.eval(`${starts}.forEach((e) => { e.dataset.old = "1"; })`);
    await page.eval(`window.flashed = false;
      new MutationObserver(() => {
        if (${loading}) window.flashed = "the skeleton";
        if (${empty}) window.flashed = "an empty conversation";
      }).observe(document.body, { childList: true, subtree: true, characterData: true })`);
    await page.eval(`location.hash = "#t1"`);
    await page.until(`!${starts}.length`);
    await Bun.sleep(300);
    expect(await page.eval<boolean | string>("window.flashed")).toBe(false);
  }, 30_000);

  test("the loading status is there empty first and filled after, so it's read out (#558)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t1");
    await page.until(`${PANEL}?.querySelector("video")`);
    const status = `${PANEL}?.querySelector('[role="status"]')`;
    expect(await page.eval<string>(`${status}?.textContent`)).toBe("");
    // Each status added, with the text it came with: text put in it by a later change of
    // its own is taken off, as the records are read in order. And whether it was filled.
    await page.eval(`window.came = new Map(); window.filled = false;
      new MutationObserver((ms) => {
        for (const m of ms) {
          for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            for (const e of [n, ...n.querySelectorAll('[role="status"]')]) {
              if (e.getAttribute("role") === "status" && !window.came.has(e)) {
                window.came.set(e, new Set(e.childNodes));
              }
            }
          }
          const own = window.came.get(m.target);
          if (own) for (const n of m.addedNodes) own.delete(n);
        }
        if (${status}?.textContent === "Loading the video") window.filled = true;
      }).observe(document.body, { childList: true, subtree: true })`);
    await page.eval(`location.hash = "#t2"`);
    await page.until(`window.filled && ${PANEL}?.querySelector("video")`);
    const full = `[...window.came.values()].some((kids) => [...kids].some((k) => k.textContent === "Loading the video"))`;
    expect(await page.eval<boolean>(full)).toBe(false);
    expect(await page.eval<string>(`${status}?.textContent`)).toBe("");
  }, 30_000);

  test("a thread's video from its last visit can't be changed until it's fetched again (#570)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    const clip = `${PANEL}?.querySelector('[data-row="Clips"] button')`;
    await page.until(clip);
    await page.eval(`location.hash = "#t1"`);
    await page.until(`${PANEL}?.querySelector("video")`);
    await page.eval("window.holdVideo = true");
    await page.eval(`location.hash = "#t2"`);
    await page.until(clip);
    // Its clips show at once, and a clip picked can't be changed or dragged: its order may be old.
    await page.eval(`${clip}.click()`);
    const card = `${PANEL}.querySelector('section[aria-label^="Clip: "]')`;
    await page.until(card);
    const off = `[...${card}.querySelectorAll("button")].every((b) => b.disabled)`;
    expect(await page.eval<boolean>(off)).toBe(true);
    await page.eval("delete window.holdVideo");
    await page.until(`!(${off})`);
  }, 30_000);

  test("the side panel and the dock aren't remounted when a new thread's video loads (#678)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t1");
    await page.until(`${PANEL}?.querySelector("video")`);
    // t2 hasn't been opened, so its panel and dock are drawn while its video is still coming.
    await page.eval("window.holdVideo = true");
    await page.eval(`location.hash = "#t2"`);
    await page.until(`${PANEL} && document.getElementById("dock")`);
    await page.eval(
      `${PANEL}.dataset.mark = "1"; document.getElementById("dock").dataset.mark = "1"`,
    );
    await page.eval("delete window.holdVideo");
    await page.until(`${PANEL}?.querySelector("video")`);
    expect(await page.eval<string>(`${PANEL}.dataset.mark`)).toBe("1");
    expect(await page.eval<string>(`document.getElementById("dock").dataset.mark`)).toBe("1");
  }, 30_000);

  test("the player, the timeline and the versions, going back and keeping", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t2");
    await page.until(`${PANEL}?.querySelector("video")`);
    await page.until(`${PANEL}.querySelector('[data-row="Clips"] button')`);
    expect(await count(page, '[data-row="Clips"] button')).toBe(5);
    const text = await panelText(page);
    for (const seen of ["Preview", "Timeline", "What changed", "History", "Keep this version"]) {
      expect(text).toContain(seen);
    }
    await page.until(
      `[...${PANEL}.querySelectorAll("img")].filter((i) => i.offsetParent).every((i) => i.complete)`,
    );
    await shot(page, "panel-light");

    await page.click("All rows", "#review-panel button");
    await page.until(`${PANEL}.querySelector('[data-row="Overlays"]')`);
    for (const row of ["Text", "Overlays", "Sound", "Captions"]) {
      expect(await count(page, `[data-row="${row}"]`)).toBe(1);
    }
    expect(await panelText(page)).toContain("Captions on");
    await shot(page, "timeline-open");

    // History's newest row opens to its changes, each with its pictures in a wipe (#666).
    await page.click("History", "#review-panel button");
    const newest = `${PANEL}.querySelector('[aria-label="History"] > li')`;
    await page.until(newest);
    await page.eval(`${newest}.querySelector("button").click()`);
    await page.until(`${newest}.querySelector('[role="slider"]')`);
    const pair = await page.eval<string[]>(
      `[...${newest}.querySelector('[role="slider"]').parentElement.querySelectorAll("img")].map((i) => i.alt)`,
    );
    expect(pair).toEqual([
      "After: Warmed the colour so skin looks natural.",
      "Before: Warmed the colour so skin looks natural.",
    ]);
    expect(
      await page.eval<string>(
        `${newest}.querySelector('[role="slider"]').getAttribute("aria-valuenow")`,
      ),
    ).toBe("50");
    await shot(page, "compare");

    const before = await versions(page);
    await page.click("Go back to this", "#review-panel button");
    await page.until(
      `document.querySelector('[role="dialog"]')?.innerText.includes("Nothing is lost")`,
    );
    // It's this thread's copy that goes back, not the video everyone sees (#421).
    expect(
      await page.eval<string>(`document.querySelector('[role="dialog"]').innerText`),
    ).toContain("This thread's copy of the video goes back to how it was then.");
    await page.click("Go back", '[role="dialog"] button');
    await page.until(`${versionsIn(PANEL)} === ${before + 1}`);
    // The picture is of the edit before going back, and says so (#403).
    await page.until(`${allText(PANEL)}.includes("from before the last change")`);

    // The video was kept from another thread since: keeping says what it replaces, and how (#421).
    expect(await panelText(page)).toContain(
      "The video's current version is newer than this thread's start.",
    );
    await page.click("Keep this version", "#review-panel button");
    await page.until(
      `document.querySelector('[role="dialog"]')?.innerText.includes('"Kept: Tighter intro"')`,
    );
    const dialog = await page.eval<string>(`document.querySelector('[role="dialog"]').innerText`);
    expect(dialog).toContain("stays in the video's versions");
    // True whoever saved it: another thread, or the project folder itself.
    expect(dialog).toContain("is newer than this thread's start");
    expect(dialog).not.toContain("another thread");
    expect(dialog).toContain("Dropped the two false starts at the beginning.");
    expect(
      await page.eval<string[]>(
        `[...document.querySelectorAll('[role="dialog"] img')].map((i) => i.alt)`,
      ),
    ).toEqual([
      "After: Took out 14 pauses, 23 seconds in all.",
      "Before: Took out 14 pauses, 23 seconds in all.",
    ]);
    await shot(page, "keep-replaces");
    await page.click("Keep it", '[role="dialog"] button');
    await page.until(`!${allText(PANEL)}.includes("Keep this version")`);
    expect(await panelText(page)).toContain("This thread's edit is the video's current one.");
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);

    const dark = await open({ width: 1440, height: 900, dark: true }, "#t2");
    await dark.until(`${PANEL}?.querySelector('[data-row="Clips"] button')`);
    await dark.until(
      `[...${PANEL}.querySelectorAll("img")].filter((i) => i.offsetParent).every((i) => i.complete)`,
    );
    await shot(dark, "panel-dark");
  }, 60_000);

  test("a thread with nothing rendered makes its own preview", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t4");
    await page.until(`${PANEL}?.innerText.includes("Render a preview")`);
    expect(await panelText(page)).toContain("once the agent renders it");
    expect(await count(page, '[data-row="Clips"] button')).toBe(2);
    await shot(page, "panel-empty");
    // The draft is held before it's done, so its progress can be looked at.
    await page.eval("window.holdFake = true");
    await page.click("Render a preview", "#review-panel button");
    await page.until(
      `${PANEL}.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") === "80"`,
    );
    expect(await panelText(page)).toContain("Making a preview, 80%");
    await shot(page, "panel-empty-rendering");
    await page.eval("delete window.holdFake");
    // Once it's made, the panel plays it.
    await page.until(`${PANEL}.querySelector("video")`);
    await page.until(`!${PANEL}.querySelector('[role="progressbar"]')`);
    expect(await panelText(page)).toContain("Preview");
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);

    // A thread with no video at all has nothing to render, so it offers nothing.
    await page.eval(`document.querySelector('nav button[aria-label^="New thread in"]').click()`);
    await page.until(`${PANEL}?.innerText.includes("Nothing is on the timeline yet")`);
    expect(await panelText(page)).not.toContain("Render a preview");
  }, 30_000);

  test("the full video is made by hand, and a copy can be saved (#427)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t4");
    await page.until(`${PANEL}?.innerText.includes("Render the full video")`);
    // A preview isn't a finished video: nothing to save yet.
    expect(await panelText(page)).not.toContain("Save a copy");
    await page.eval("window.holdFake = true");
    await page.click("Render the full video", "#review-panel button");
    await page.until(`${allText(PANEL)}.includes("Making the full video, 80%")`);
    await page.eval("delete window.holdFake");
    await page.until(`${PANEL}.querySelector("video")`);
    await page.until(`!${PANEL}.querySelector('[role="progressbar"]')`);
    expect(await panelText(page)).toContain("Final");
    // In a browser it's a download, under the video's name, which the server gives.
    const save = await page.eval<string | null>(
      `${PANEL}.querySelector('a[aria-label="Save a copy of Episode 12"][download]')?.getAttribute("href") ?? null`,
    );
    expect(save).toMatch(/[?&]download$/);
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);
    await shot(page, "panel-full-video");
  }, 30_000);

  test("a folder the desktop app can't open says so and offers the save instead (#427)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t4");
    await page.until(`${PANEL}?.innerText.includes("Render the full video")`);
    // The desktop app is there, and the video has no copy in the project's folder.
    await page.eval(`window.mockingbirdDesktop = { showInFolder: () => Promise.resolve(false) }`);
    await page.eval("window.holdFake = true");
    await page.click("Render the full video", "#review-panel button");
    await page.until(`${allText(PANEL)}.includes("Making the full video, 80%")`);
    await page.eval("delete window.holdFake");
    await page.until(`${allText(PANEL)}.includes("Show in folder")`);
    await page.click("Show in folder", "#review-panel button");
    await page.until(
      `${PANEL}.querySelector('a[aria-label="Save a copy of Episode 12"][download]')`,
    );
    expect(
      await page.eval<string>(`document.querySelector('main [role="status"]').innerText`),
    ).toBe("Episode 12 isn't in the project's folder yet. Save a copy of it instead.");
    expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);
  }, 30_000);

  test("a look board is called one, and the question about it shows it (#420)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t6");
    const CARD = `document.querySelector('section[aria-label="A question for you"]')`;
    await page.until(`${CARD}?.querySelector('video[aria-label="Look board"]')`);
    await page.until(`${PANEL}?.querySelector("video")`);
    const text = await panelText(page);
    expect(text).toContain("Look board");
    expect(text).not.toContain("Final");
    expect(await page.eval<string>(`${PANEL}.querySelector("video").ariaLabel`)).toBe("Look board");
    // Nothing on a board can be picked as if it were the video.
    expect(await page.eval<boolean>(`!!${PANEL}.querySelector('[data-picture]')`)).toBe(false);
    await shot(page, "look-card");
    await page.click("Yes", 'section[aria-label="A question for you"] button');
    await page.until(`!${CARD}?.querySelector("video")`);
    expect(await page.eval<string>(`${CARD}.innerText`)).toContain("You answered");
  }, 30_000);

  test("the timeline shows the video the picture is of, and a pick holds (#401)", async () => {
    const page = await open({ width: 1440, height: 900 }, "#t5");
    await page.until(`${PANEL}?.querySelector("video")`);
    await page.until(`${PANEL}.querySelector('[data-row="Clips"] button')`);
    const which = `${PANEL}.querySelector('[aria-label="Which video"]').innerText`;
    // The first video has two clips; the one rendered, and shown, has one.
    expect(await page.eval<string>(which)).toBe("Episode 12 short");
    expect(await count(page, '[data-row="Clips"] button')).toBe(1);
    // The person picks the other video, and it stays picked while no newer render comes.
    await page.eval(`${PANEL}.querySelector('[aria-label="Which video"]').click()`);
    await page.until(`document.querySelector('[role="option"]')`);
    await page.eval(
      `[...document.querySelectorAll('[role="option"]')].find((o) => o.innerText === "Episode 12").click()`,
    );
    await page.until(`${PANEL}.querySelectorAll('[data-row="Clips"] button').length === 2`);
    await Bun.sleep(300);
    expect(await page.eval<string>(which)).toBe("Episode 12");
    // A clip picked there, whose id the other video's clip has too.
    await page.click("All rows", "#review-panel button");
    await page.until(`${PANEL}.querySelector('[data-row="Captions"]')`);
    await page.eval(`${PANEL}.querySelector('[data-row="Clips"] button[title="Intro"]').click()`);
    await page.until(`${PANEL}.querySelector('[role="tabpanel"] [aria-pressed="true"]')`);
    // Picking a render then shows that render's video on the timeline, not the one picked before.
    // The menu opens on a real press, not a scripted click.
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const r = [...${PANEL}.querySelectorAll("button")].find((b) => b.innerText.startsWith("Other renders")).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    await page.until(`document.querySelectorAll('[role="menuitem"]').length === 2`);
    await page.eval(`document.querySelectorAll('[role="menuitem"]')[1].click()`);
    await page.until(`${PANEL}.querySelectorAll('[data-row="Clips"] button').length === 1`);
    expect(await page.eval<string>(which)).toBe("Episode 12 short");
    // The pick was of the other video, so nothing here is picked.
    expect(await count(page, '[role="tabpanel"] [aria-pressed="true"]')).toBe(0);
  }, 30_000);

  test("narrow windows switch between the conversation and the video", async () => {
    const page = await open({ width: 800, height: 900 }, "#t2");
    await page.until(`document.querySelector('[role="log"]')`);
    expect(await visible(page, PANEL)).toBe(false);
    await page.click("Tabs", "header button");
    await page.until(`${PANEL}.getBoundingClientRect().width > 400`);
    expect(await visible(page, `document.querySelector('[role="log"]')`)).toBe(false);
    await page.click("Conversation", "header button");
    await page.until(`document.querySelector('[role="log"]').getBoundingClientRect().width > 0`);
    expect(await visible(page, PANEL)).toBe(false);

    const phone = await open({ width: 390, height: 844 }, "#t2");
    await phone.click("Tabs", "header button");
    await phone.until(`${PANEL}?.querySelector('[data-row="Clips"] button')`);
    await phone.until(
      `[...${PANEL}.querySelectorAll("img")].filter((i) => i.offsetParent).every((i) => i.complete)`,
    );
    const wide = `document.documentElement.scrollWidth > window.innerWidth || ${PANEL}.scrollWidth > ${PANEL}.clientWidth`;
    expect(await phone.eval<boolean>(wide)).toBe(false);
    await shot(phone, "panel-phone");
  }, 30_000);

  test("a new thread's panel fits its column at every width, and a finger can press (#402)", async () => {
    const wide = `document.documentElement.scrollWidth > innerWidth || ${PANEL}.scrollWidth > ${PANEL}.clientWidth`;
    for (const width of [1280, 430, 412, 375]) {
      const page = await open({ width, height: 900 }, "");
      // A new thread has nothing rendered: the empty player is what used to push the panel wide.
      await page.eval(`document.querySelector('nav button[aria-label^="New thread in"]').click()`);
      if (width < 1024) await page.click("Tabs", "header button");
      await page.until(`${PANEL}?.innerText.includes("Nothing is on the timeline yet")`);
      expect({ width, wide: await page.eval<boolean>(wide) }).toEqual({ width, wide: false });
    }

    const size = (page: Page, selector: string) =>
      page.eval<number[]>(
        `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })()`,
      );
    const phone = await open({ width: 375, height: 800 }, "#t2");
    for (const label of ["Show projects", "Attach files"]) {
      expect(await size(phone, `[aria-label="${label}"]`)).toEqual([44, 44]);
    }
    for (const tab of [0, 1]) {
      const r = await phone.eval<number>(
        `document.querySelectorAll("header fieldset button")[${tab}].getBoundingClientRect().height`,
      );
      expect(r).toBe(44);
    }
    await phone.eval(`document.querySelector('[aria-label="Show projects"]').click()`);
    for (const label of [
      "Close the list",
      "New thread in Lisbon interview",
      "More for Lisbon interview",
    ]) {
      expect(await size(phone, `aside [aria-label="${label}"]`)).toEqual([44, 44]);
    }
    await phone.eval(
      `document.querySelector('[aria-label="Library of Lisbon interview"]').click()`,
    );
    await phone.until(`document.querySelector('[role="dialog"]')`);
    expect(await size(phone, '[role="dialog"] > button:last-child')).toEqual([44, 44]);

    // On the narrowest phone the model and the effort go on their own line, whole.
    const small = await open({ width: 320, height: 700 }, "#t2");
    await small.until(`document.querySelector('form [aria-label="Effort"]')`);
    const cut = await small.eval<string[]>(
      `[...document.querySelectorAll('form [aria-label="Model"], form [aria-label="Effort"]')].filter((e) => { const s = e.querySelector("span"); return s.scrollWidth > s.clientWidth || e.getBoundingClientRect().width < 48; }).map((e) => e.getAttribute("aria-label"))`,
    );
    expect(cut).toEqual([]);
    // With no choice made, the pickers say what they're on (#413).
    expect(
      await small.eval<string[]>(
        `[...document.querySelectorAll('form [aria-label="Model"], form [aria-label="Effort"]')].map((e) => e.innerText.trim())`,
      ),
    ).toEqual(["Default model", "Default effort"]);
  }, 60_000);
});
