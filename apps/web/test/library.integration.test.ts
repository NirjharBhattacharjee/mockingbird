import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GIT_WORDS, type launch, type Page, showOnly } from "./browser.ts";
import { servePage, shot } from "./serve.ts";

/**
 * A project's library (#392) in the pinned headless Chrome, on the in-page
 * fake server (`?fake`). With MOCKINGBIRD_SHOTS set to a folder, it saves
 * screenshots there: light, dark and phone width, files on their way in, a
 * refusal, a clip playing and an empty library.
 */

/** The library, in the dialog or in the Files tab, and the file being watched or looked at over it. */
const LIB = `[...document.querySelectorAll('[role="dialog"]'), ...document.querySelectorAll("#side-library")].find((d) => d.querySelector("[data-group]"))`;
const VIEWER = `[...document.querySelectorAll('[role="dialog"]')].find((d) => !d.querySelector("[data-group]"))`;
const text = (page: Page) => page.eval<string>(`${LIB}?.innerText ?? ""`);
const counts = (page: Page) =>
  page.eval<Record<string, number>>(
    `Object.fromEntries([...${LIB}.querySelectorAll("[data-group]")].map((g) => [g.dataset.group, Number(g.querySelector("[data-count]").textContent)]))`,
  );
/** Opens the group `title` if it's shut, and picks its file `name`, so its preview shows. */
const pick = async (page: Page, title: string, name: string) => {
  const group = `${LIB}.querySelector('[data-group="${title}"]')`;
  await page.eval(`${group}.ariaExpanded === "true" || ${group}.querySelector(".row").click()`);
  const row = `[...${group}.querySelectorAll("[data-file]")].find((r) => r.querySelector("[title]").title === ${JSON.stringify(name)})`;
  await page.until(row);
  await page.eval(`${row}.focus(), ${row}.click()`);
  await page.until(`${DETAIL}.innerText.includes(${JSON.stringify(name)})`);
};
const DETAIL = `${LIB}.querySelector('[aria-label="Picked file"]')`;
const pictures = (page: Page) =>
  page.until(`[...${LIB}.querySelectorAll("img")].every((i) => i.complete)`);
const pressEscape = (page: Page) =>
  page.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
/** Hands the library files as the browser's own picker would, or as a drop on it. */
const give = (page: Page, names: string[], how: "pick" | "drop" = "pick") =>
  page.eval(`(() => {
    const files = new DataTransfer();
    for (const name of ${JSON.stringify(names)}) files.items.add(new File(["x"], name));
    if (${how === "drop"}) {
      return ${LIB}.querySelector("[data-drop]").dispatchEvent(new DragEvent("drop", { dataTransfer: files, bubbles: true }));
    }
    const input = ${LIB}.querySelector('input[type="file"]');
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the library (integration)", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(async () => {
    await close?.();
  });

  const open = async (o: { width: number; height: number; dark?: boolean }, at = "#t2") => {
    const page = await chrome.open("about:blank");
    await page.view(o);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${at}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    return page;
  };
  /** Opens the library of the project called `name` from the list, which is a drawer on a phone. */
  const library = async (page: Page, name: string, phone = false) => {
    if (phone)
      await page.eval(`document.querySelector('button[aria-label="Show projects"]').click()`);
    await showOnly(page, name);
    // Focused first, as a click or the keyboard leaves it, so closing can put focus back.
    const button = `document.querySelector('nav button[aria-label="Files of ${name}"]')`;
    await page.eval(`${button}.focus(), ${button}.click()`);
    await page.until(`${LIB}?.querySelector("[data-group]")`);
    await pictures(page);
  };

  /**
   * What a person does there: looks at what the project holds, adds files and
   * watches them come in, reads why one was refused, and plays a clip.
   */
  const walk = async (
    o: { width: number; height: number; dark?: boolean },
    name: string,
    at: string,
  ) => {
    const phone = o.width < 600;
    const page = await open(o, at);
    await library(page, "Lisbon interview", phone);
    // The open project's are in its Files tab. Any other's are in a dialog over the thread.
    expect(await page.eval<boolean>(`${LIB}.id === "side-library"`)).toBe(at === "#t2");
    expect(await counts(page)).toEqual({
      Footage: 4,
      Pictures: 2,
      Music: 2,
      Fonts: 2,
      "Finished videos": 2,
    });
    const seen = await text(page);
    for (const words of ["Files of Lisbon interview", "Add files", "interview.mov", "1:10:00"]) {
      expect(seen).toContain(words);
    }
    // The thread it was opened over is still the open one, with its conversation and its video.
    expect(await page.eval<string>("location.hash")).toBe(at);
    expect(await page.eval<boolean>(`!!document.querySelector('[role="log"]')`)).toBe(true);
    expect(await page.eval<boolean>(`!!document.querySelector('#review-panel')`)).toBe(true);
    // Nothing is wider than the window, and what's pressed is big enough for a finger.
    const wide = `document.documentElement.scrollWidth > window.innerWidth || ${LIB}.scrollWidth > ${LIB}.clientWidth`;
    expect(await page.eval<boolean>(wide)).toBe(false);
    const small = await page.eval<string[]>(
      `[...${LIB}.querySelectorAll("header button")].filter((b) => b.getBoundingClientRect().height < 36).map((b) => b.innerText)`,
    );
    expect(small).toEqual([]);
    await shot(page, `library-${name}`);

    // Two files, held on their way in so the progress can be looked at.
    await page.eval("window.holdFake = true");
    await give(page, ["beach.mp4", "notes.txt"]);
    await page.until(`${LIB}.querySelector('[role="progressbar"]')`);
    expect(await text(page)).toContain("Adding 1 of 2");
    expect(
      await page.eval<boolean>(`[...${LIB}.querySelectorAll("header button")][0].disabled`),
    ).toBe(true);
    if (!phone && !o.dark) await shot(page, "library-adding");
    await page.eval("delete window.holdFake");
    await page.until(`!${LIB}.querySelector('[role="progressbar"]')`);
    await page.until(
      `${LIB}.querySelector('[data-group="Footage"]').innerText.includes("beach.mp4")`,
    );
    expect((await counts(page)).Footage).toBe(5);
    expect(await page.eval<string>(`${LIB}.querySelector('[role="alert"]').innerText`)).toBe(
      "mockingbird can't use notes.txt. It takes video, sound, pictures and fonts.",
    );
    await pictures(page);
    await shot(page, `library-${name}-refusal`);

    // The same file again isn't a second copy, and says so. A drop goes the same way as the picker.
    await give(page, ["beach.mp4", "evening.mp3"], "drop");
    await page.until(`${LIB}.innerText.includes("beach.mp4 was already in Files.")`);
    await page.until(
      `${LIB}.querySelector('[data-group="Music"]').innerText.includes("evening.mp3")`,
    );
    expect(await counts(page)).toMatchObject({ Footage: 5, Music: 3 });
    expect(await page.eval<boolean>(`!!${LIB}.querySelector('[role="alert"]')`)).toBe(false);
    await page.eval(`${LIB}.querySelector('button[aria-label="Dismiss"]').click()`);
    await page.until(`!${LIB}.innerText.includes("already in Files")`);

    // A clip plays over the library, with the browser's own controls.
    await pick(page, "Footage", "interview.mov");
    await shot(page, `library-${name}-picked`);
    await page.eval(`${DETAIL}.querySelector('button[aria-label="Play interview.mov"]').click()`);
    await page.until(`${VIEWER}?.querySelector("video")?.readyState >= 1`);
    expect(await page.eval<string>(`${VIEWER}.querySelector("h2").innerText`)).toBe(
      "interview.mov",
    );
    expect(await page.eval<boolean>(`${VIEWER}.querySelector("video").controls`)).toBe(true);
    await shot(page, `library-${name}-playing`);
    await pressEscape(page);
    await page.until(`!${VIEWER}`);
    // A picture opens the same way, and a sound plays where it is.
    await pick(page, "Pictures", "logo.png");
    await page.eval(`${DETAIL}.querySelector('button[aria-label="Open logo.png"]').click()`);
    await page.until(`${VIEWER}?.querySelector("img")?.complete`);
    expect(await page.eval<string>(`${VIEWER}.querySelector("img").alt`)).toBe("logo.png");
    await pressEscape(page);
    await page.until(`!${VIEWER}`);
    for (const [group, sound] of [
      ["Music", "soft piano.mp3"],
      ["Footage", "voiceover.wav"],
    ] as const) {
      await pick(page, group, sound);
      expect(
        await page.eval<boolean>(
          `!!${DETAIL}.querySelector('audio[controls][aria-label="Play ${sound}"]')`,
        ),
      ).toBe(true);
    }

    // No version-control word and no path anywhere in it.
    const all = await text(page);
    expect(all).not.toMatch(GIT_WORDS);
    expect(all).not.toMatch(/[/\\]/);
    return page;
  };

  test("the library from the list: groups, adding files, a refusal, playing a clip", async () => {
    const page = await walk({ width: 1440, height: 900 }, "light", "#t4");
    // Escape closes it, and the thread underneath was never left.
    await pressEscape(page);
    await page.until(`!${LIB}`);
    expect(await page.eval<string>("document.activeElement?.getAttribute('aria-label')")).toBe(
      "Files of Lisbon interview",
    );
    expect(await page.eval<boolean>(`!!document.querySelector('[role="log"]')`)).toBe(true);

    // A project with nothing in it says what goes in each group.
    await library(page, "Podcast episode 12");
    expect(await counts(page)).toEqual({
      Footage: 0,
      Pictures: 0,
      Music: 0,
      Fonts: 0,
      "Finished videos": 0,
    });
    await page.eval(
      `${LIB}.querySelectorAll('[data-group][aria-expanded="false"] > .row').forEach((r) => r.click())`,
    );
    await page.until(`!${LIB}.querySelector('[aria-expanded="false"]')`);
    const empty = await text(page);
    for (const line of [
      "Video you shot or recorded goes here.",
      "Photos, logos and drawings to show in a video go here.",
      "Songs and sounds to play under a video go here.",
      "Fonts you want kept with this project go here.",
      "Full renders of this project's videos show up here.",
    ]) {
      expect(empty).toContain(line);
    }
    await shot(page, "library-empty");
  }, 60_000);

  /** Picks `item` from the menu of the library file `name`, opened with a real press. */
  const menu = async (page: Page, name: string, item: string) => {
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const b = ${LIB}.querySelector('button[aria-label="More for ${name}"]'); b.scrollIntoView({ block: "nearest" }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    const found = `[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.innerText.includes("${item}"))`;
    await page.until(found);
    await page.eval(`${found}.click()`);
  };
  /** The dialog over the library that isn't a viewer: a rename or a remove. */
  const ASKING = `[...document.querySelectorAll('[role="dialog"]')].find((d) => !d.querySelector("[data-group]") && !d.querySelector("video, img"))`;
  const footageText = (page: Page) =>
    page.eval<string>(`${LIB}.querySelector('[data-group="Footage"]').innerText`);

  test("a file is renamed, removed after a confirm, and one a video uses stays (#409)", async () => {
    const page = await open({ width: 1280, height: 820 });
    await library(page, "Lisbon interview");
    // Footage and music say how long they play; every file says when it came in, to the minute.
    const detail = () => page.eval<string>(`${DETAIL}.innerText`);
    await pick(page, "Footage", "interview.mov");
    expect(await detail()).toMatch(/interview\.mov\s+1:10:00 · 4\.2 GB · added .*\d:\d\d/);
    await pick(page, "Music", "soft piano.mp3");
    expect(await detail()).toMatch(/soft piano\.mp3\s+0:06 · 5\.8 MB/);

    await pick(page, "Pictures", "logo.png");
    await menu(page, "logo.png", "Rename");
    await page.until(`${ASKING}?.querySelector("input")`);
    await page.eval(`${ASKING}.querySelector("input").select()`);
    await page.text("mark");
    await page.eval(`${ASKING}.querySelector('button[type="submit"]').click()`);
    await page.until(`!${ASKING}`);
    await page.until(
      `${LIB}.querySelector('[data-group="Pictures"]').innerText.includes("mark.png")`,
    );
    expect(await text(page)).not.toContain("logo.png");
    // It's still the picked one, under its new name, with the keyboard back on its menu.
    expect(await detail()).toStartWith("mark.png");
    await page.until(`document.activeElement.ariaLabel === "More for mark.png"`);

    // Removing asks first, and says it may be the only copy of a file put there by hand.
    await pick(page, "Music", "soft piano.mp3");
    await menu(page, "soft piano.mp3", "Remove");
    await page.until(ASKING);
    const asked = await page.eval<string>(`${ASKING}.innerText`);
    expect(asked).toContain("Remove soft piano.mp3?");
    expect(asked).toContain("If you put it in the project's folder yourself");
    await shot(page, "library-remove");
    await page.eval(
      `[...${ASKING}.querySelectorAll("button")].find((b) => b.innerText === "Remove").click()`,
    );
    await page.until(`!${ASKING}`);
    await page.until(`!${LIB}.innerText.includes("soft piano.mp3")`);
    expect((await counts(page)).Music).toBe(1);
    // Nothing is picked, and the keyboard is on the row that took its place.
    expect(await detail()).toBe("Pick a file to see it here.");
    await page.until(`document.activeElement.dataset.key === "music/street ambience.wav"`);
    // Enter there picks that sound and plays it, in one press.
    await page.eval(
      `HTMLMediaElement.prototype.play = async function () { window.played = this.ariaLabel; }`,
    );
    await page.key("Enter");
    await page.until(`window.played === "Play street ambience.wav"`);

    // Footage a video uses can't go, and the dialog says which video.
    await pick(page, "Footage", "interview.mov");
    await menu(page, "interview.mov", "Remove");
    await page.until(ASKING);
    await page.eval(
      `[...${ASKING}.querySelectorAll("button")].find((b) => b.innerText === "Remove").click()`,
    );
    await page.until(`${ASKING}?.querySelector('[role="alert"]')`);
    expect(await page.eval<string>(`${ASKING}.querySelector('[role="alert"]').innerText`)).toBe(
      "interview.mov can't be removed while Interview uses it.",
    );
    await shot(page, "library-remove-refused");
    await pressEscape(page);
    await page.until(`!${ASKING}`);
    expect(await footageText(page)).toContain("interview.mov");

    // A hidden name comes in without its dot, and says so.
    await give(page, [".hidden.mov"]);
    await page.until(`${LIB}.innerText.includes(".hidden.mov was added as hidden.mov.")`);
    expect(await text(page)).not.toMatch(GIT_WORDS);
  }, 60_000);

  test("a file attached to a message says it's for that message, and can go in the library", async () => {
    const page = await open({ width: 1280, height: 820 });
    await page.eval(`(() => {
      const files = new DataTransfer();
      for (const name of ["beach.mp4", "notes.txt"]) files.items.add(new File(["x"], name));
      const input = document.querySelector('form input[type="file"]');
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    const form = `document.querySelector("form")`;
    await page.until(`${form}.innerText.includes("with this message only")`);
    // Only the video has the button: a text file can't go in the library.
    const buttons = `[...${form}.querySelectorAll('button[aria-label$="to Files"]')].map((b) => b.getAttribute("aria-label"))`;
    expect(await page.eval<string[]>(buttons)).toEqual(["Add beach.mp4 to Files"]);
    await shot(page, "composer-attached");
    // Taken off, its uploaded copy is let go too (#570).
    await page.eval(`${form}.querySelector('button[aria-label="Remove notes.txt"]').click()`);
    await page.until(`(window.discarded ?? []).includes("/uploads/notes.txt")`);
    await page.type("form textarea", "Use the beach");
    const send = `${form}.querySelector('button[type="submit"]')`;
    expect(await page.eval<boolean>(`${send}.disabled`)).toBe(false);
    // Send waits while it goes in: the copy the browser sent is removed once it's in.
    await page.eval("window.holdFake = true");
    await page.eval(`${form}.querySelector('button[aria-label="Add beach.mp4 to Files"]').click()`);
    await page.until(`${send}.disabled`);
    await page.eval("delete window.holdFake");
    await page.until(`!${form}.innerText.includes("with this message only")`);
    await page.until(`!${send}.disabled`);
    expect(await page.eval<string[]>(buttons)).toEqual([]);
    // Still attached, now as the library's copy.
    expect(
      await page.eval<string>(`${form}.querySelector('[aria-label="Attached files"]').innerText`),
    ).toContain("beach.mp4");
    await library(page, "Lisbon interview");
    expect(await footageText(page)).toContain("beach.mp4");
    // Removed while it goes in, its uploaded copy is let go only once the library has it.
    await page.eval(`(() => {
      const files = new DataTransfer();
      files.items.add(new File(["x"], "surf.mp4"));
      const input = document.querySelector('form input[type="file"]');
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    const addSurf = `${form}.querySelector('button[aria-label="Add surf.mp4 to Files"]')`;
    await page.until(addSurf);
    await page.eval("window.holdFake = true");
    await page.eval(`${addSurf}.click()`);
    await page.until(`${send}.disabled`);
    await page.eval(`${form}.querySelector('button[aria-label="Remove surf.mp4"]').click()`);
    await Bun.sleep(300);
    expect(await page.eval<string[]>("window.discarded")).not.toContain("/uploads/surf.mp4");
    await page.eval("delete window.holdFake");
    await page.until(`(window.discarded ?? []).includes("/uploads/surf.mp4")`);
  }, 60_000);

  test("footage goes on the video picked in the timeline's menu (#460)", async () => {
    const page = await open({ width: 1440, height: 900 });
    const panel = `document.querySelector('#dock')`;
    const which = `${panel}.querySelector('[aria-label="Which video"]')`;
    const clips = `[...${panel}.querySelectorAll('[data-row="Clips"] button')].map((b) => b.title)`;
    await page.until(which);
    expect(await page.eval<string>(`${which}.innerText`)).toBe("Interview");
    await page.eval(`${which}.click()`);
    await page.until(`document.querySelector('[role="option"]')`);
    await page.eval(
      `[...document.querySelectorAll('[role="option"]')].find((o) => o.innerText === "Short").click()`,
    );
    await page.until(`${which}.innerText === "Short"`);
    await library(page, "Lisbon interview");
    await pick(page, "Footage", "tram on the hill.mp4");
    const add = `${LIB}.querySelector('button[aria-label="Add tram on the hill.mp4 to the timeline"]')`;
    await page.until(`${add} && !${add}.disabled`);
    await page.eval(`${add}.click()`);
    await page.until(`${clips}.length > 0`);
    expect(await page.eval<string>(`${which}.innerText`)).toBe("Short");
    expect(await page.eval<string[]>(clips)).toEqual(["tram on the hill.mp4"]);
  }, 60_000);

  test("the same in dark, in the open project's Files tab", async () => {
    await walk({ width: 1440, height: 900, dark: true }, "dark", "#t2");
  }, 60_000);

  test("the same at phone width, from the drawer", async () => {
    const page = await walk({ width: 390, height: 844 }, "phone", "#t4");
    // It fills the window, and the drawer it was opened from is out of the way.
    const box = await page.eval<{ w: number; h: number }>(
      `(() => { const r = ${LIB}.getBoundingClientRect(); return { w: r.width, h: r.height }; })()`,
    );
    expect(box).toEqual({ w: 390, h: 844 });
  }, 60_000);
});
